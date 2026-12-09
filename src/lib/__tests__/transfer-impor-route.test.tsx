import ExcelJS from "exceljs";
import JSZip from "jszip";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { holder } = vi.hoisted(() => ({ holder: { db: null as unknown } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => holder.db }));
vi.mock("next/navigation", () => ({ redirect: (u: string): never => { throw new Error(`redirect:${u}`); } }));
import { GET } from "@/app/(app)/kas-bank/transfer/impor/template/route";
import ImporTransferPage from "@/app/(app)/kas-bank/transfer/impor/page";

function db(user: boolean, role: string, active = true) {
  const q = (data: unknown, rows: unknown[] = [{ id: "a", nama: "Bank BCA Toko (1)", jenis: "Bank", coa_code: "120001", no_rekening: null, branch_id: null, is_active: true }]) => { const c: Record<string, unknown> = {}; for (const m of ["select", "eq", "order"]) c[m] = () => c; c.maybeSingle = async () => ({ data, error: null }); c.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(r); return c; };
  holder.db = { auth: { getUser: async () => ({ data: { user: user ? { id: "u" } : null } }) }, from: (t: string) => t === "branches" ? q(null, [{ id: "br1", name: "Kamo Petshop Ciomas", is_active: true }]) : q(t === "profiles" ? { role, is_active: active } : null) };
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
      expect(res.headers.get("content-disposition")).toContain("Format-Impor-Transfer-Kas-Bank-KamoGroup.xlsx");
      expect(Buffer.from(await res.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
    }
  });
  it("the xlsx template has the separate branch columns, dropdowns and the branch list", async () => {
    db(true, "FINANCE");
    const book = new ExcelJS.Workbook();
    const bytes = new Uint8Array(await (await GET(req())).arrayBuffer());
    await book.xlsx.load(Buffer.from(bytes) as never);
    const sheet = book.getWorksheet("Transfer")!;
    expect(sheet.getRow(1).values).toEqual([undefined, "Tanggal", "Cabang Asal", "Rekening Asal", "Cabang Tujuan", "Rekening Tujuan", "Nominal", "Keterangan", "Nomor Referensi", "Biaya Admin"]);
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    for (const sqref of ["B2:B201", "C2:C201", "D2:D201", "E2:E201"]) expect(xml).toMatch(new RegExp(`<dataValidation type="list"[^>]*sqref="${sqref}"`));
    expect(book.getWorksheet("Daftar cabang")!.getColumn(1).values.slice(2)).toEqual(["Pusat / tanpa cabang", "Kamo Petshop Ciomas"]);
    expect(book.getWorksheet("Daftar rekening")!.getCell("E2").value).toBe("Bank BCA Toko (1) [120001] - Pusat / tanpa cabang");
  });
  it("serves the csv template", async () => {
    db(true, "FINANCE");
    const res = await GET(req("?format=csv"));
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(await res.text()).toContain("Tanggal;Cabang Asal;Rekening Asal;Cabang Tujuan;Rekening Tujuan;Nominal");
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
