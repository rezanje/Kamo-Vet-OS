import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ res: { data: null as unknown, error: null as unknown }, thrown: false, calls: [] as string[] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (s.thrown) throw new Error("db down");
    return { rpc: async (name: string) => { s.calls.push(name); return s.res; } };
  },
}));
import { KoreksiBayarPanel } from "../KoreksiBayarPanel";

const html = async (mode: "banner" | "tombol") => renderToStaticMarkup(await KoreksiBayarPanel({ visitId: "v1", invoiceId: "i1", mode }));
beforeEach(() => { s.res = { data: null, error: null }; s.thrown = false; s.calls = []; });

describe("KoreksiBayarPanel", () => {
  it("penerimaan dibatalkan dan peran boleh: banner dengan kalimat tetap + tautan koreksi, tombol terpisah disembunyikan", async () => {
    s.res = { data: { state: "B", cancelled_unpaid: true, cancelled_amount: 220000, can_correct: true, refuse: null }, error: null };
    const b = await html("banner");
    expect(b).toContain("Penerimaan dibatalkan: jangan tagih ulang, pakai Koreksi tindakan");
    expect(b).toContain("Rp");
    expect(b).toContain("/klinik/pembayaran/v1/koreksi-tindakan?invoice_id=i1");
    expect(await html("tombol")).toBe("");
    expect(s.calls).toEqual(["clinic_invoice_receipt_state", "clinic_invoice_receipt_state"]);
  });
  it("penerimaan dibatalkan tetapi peran tidak boleh: banner tanpa tautan, minta Owner", async () => {
    s.res = { data: { state: "B", cancelled_unpaid: true, cancelled_amount: 50000, can_correct: false, refuse: null }, error: null };
    const b = await html("banner");
    expect(b).toContain("jangan tagih ulang");
    expect(b).toContain("Minta Owner");
    expect(b).not.toContain("koreksi-tindakan?invoice_id");
  });
  it("tagihan Lunas yang boleh dikoreksi: hanya tombol, tanpa banner", async () => {
    s.res = { data: { state: "A", cancelled_unpaid: false, can_correct: true, refuse: null }, error: null };
    expect(await html("banner")).toBe("");
    expect(await html("tombol")).toContain("Koreksi tindakan setelah bayar");
  });
  it("tagihan yang ditolak (diskon dll.) atau tanpa keadaan: tidak ada tombol", async () => {
    s.res = { data: { state: "A", cancelled_unpaid: false, can_correct: true, refuse: { code: "DISKON", message: "x" } }, error: null };
    expect(await html("tombol")).toBe("");
    s.res = { data: { state: null, cancelled_unpaid: false, can_correct: true, refuse: null }, error: null };
    expect(await html("tombol")).toBe("");
  });
  it("gagal baca (galat atau database mati): tidak tampil apa pun, halaman tagihan tidak rusak", async () => {
    s.res = { data: null, error: { message: "boom" } };
    expect(await html("banner")).toBe("");
    s.thrown = true;
    expect(await html("tombol")).toBe("");
  });
});
