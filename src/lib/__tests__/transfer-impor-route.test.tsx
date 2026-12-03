import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { holder } = vi.hoisted(() => ({ holder: { db: null as unknown } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => holder.db }));
vi.mock("next/navigation", () => ({ redirect: (u: string): never => { throw new Error(`redirect:${u}`); } }));
import { GET } from "@/app/(app)/kas-bank/transfer/impor/template/route";
import ImporTransferPage from "@/app/(app)/kas-bank/transfer/impor/page";

function db(user: boolean, role: string, active = true) {
  const q = (data: unknown) => { const c: Record<string, unknown> = {}; for (const m of ["select", "eq", "order"]) c[m] = () => c; c.maybeSingle = async () => ({ data, error: null }); c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: [{ id: "a", nama: "Bank BCA Toko (1)", jenis: "Bank", coa_code: "120001", no_rekening: null, branch_id: null, is_active: true }], error: null }).then(r); return c; };
  holder.db = { auth: { getUser: async () => ({ data: { user: user ? { id: "u" } : null } }) }, from: (t: string) => q(t === "profiles" ? { role, is_active: active } : null) };
}
const req = (q = "") => new Request(`http://localhost/kas-bank/transfer/impor/template${q}`);
beforeEach(() => vi.clearAllMocks());

describe("template route", () => {
  it("serves the xlsx template with the account sheet to the four allowed roles", async () => {
    for (const role of ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"]) {
      db(true, role);
      const res = await GET(req());
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("spreadsheetml");
      expect(res.headers.get("content-disposition")).toContain("Format-Impor-Transfer-Kas-Bank-VetOS.xlsx");
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
    }
  });
  it("serves the csv template", async () => {
    db(true, "FINANCE");
    const res = await GET(req("?format=csv"));
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(await res.text()).toContain("Tanggal;Rekening Asal;Rekening Tujuan;Nominal");
  });
  it("401 without a session, 403 for other roles or inactive users", async () => {
    db(false, "OWNER"); expect((await GET(req())).status).toBe(401);
    db(true, "KASIR"); expect((await GET(req())).status).toBe(403);
    db(true, "FINANCE", false); expect((await GET(req())).status).toBe(403);
  });
});

describe("import page access", () => {
  it("redirects anonymous users to login and shows a refusal banner to other roles", async () => {
    db(false, "OWNER");
    await expect(ImporTransferPage()).rejects.toThrow("redirect:/login");
    db(true, "KASIR");
    const refusal = renderToStaticMarkup(await ImporTransferPage());
    expect(refusal).toContain("Hanya OWNER/ADMIN/FINANCE aktif");
    expect(refusal).not.toContain("Periksa berkas");
  });
  it("renders the form and the account list for an allowed role", async () => {
    db(true, "FINANCE");
    const tree = renderToStaticMarkup(await ImporTransferPage());
    expect(tree).toContain("Bank BCA Toko (1)");
    expect(tree).toContain("/kas-bank/transfer/impor/template");
    expect(tree).toContain("Periksa berkas");
    expect(tree).toContain("tidak ada");
  });
});
