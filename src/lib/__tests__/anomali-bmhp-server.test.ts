import { describe, expect, it } from "vitest";
import { bikinKlienTiruan } from "@/test-support/klien-tiruan";
import { muatAnomaliBmhp, muatBarisBmhp } from "@/lib/anomali-bmhp-server";
import type { createClient } from "@/lib/supabase/server";

type Klien = Awaited<ReturnType<typeof createClient>>;
const idUuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const komp = (cost: number) => ({ version: 1, cost, components: [{ name: "Obat", item_id: "o", qty: 1, unit: "1ML", factor: 1, base_qty: 1, cost }] });

function dunia(jumlahInvoice: number, perInvoice = 1) {
  const invoices = Array.from({ length: jumlahInvoice }, (_, i) => ({
    id: idUuid(i + 1), visit_id: idUuid(10_000 + i), invoice_no: `INV-${i + 1}`, created_at: "2026-11-10T03:00:00+00:00", voided_at: null,
    visits: { branch_id: i % 2 ? "b2" : "b1", branches: { name: i % 2 ? "Bogor" : "Granada" } },
  }));
  const invoice_items = invoices.flatMap((inv, i) => Array.from({ length: perInvoice }, (_, j) => ({
    id: idUuid(100_000 + i * 10 + j), invoice_id: inv.id, deskripsi: `Item ${j}`, qty: 1, harga: 100000, hpp: 75000, bmhp_components: komp(75000), service_performers: { doctor_name: "DRH A" },
  })));
  // baris yang tidak boleh terbaca: tanpa BMHP, harga 0
  invoice_items.push({ id: idUuid(999_001), invoice_id: invoices[0].id, deskripsi: "Jasa", qty: 1, harga: 100000, hpp: 0, bmhp_components: null as never, service_performers: null as never });
  invoice_items.push({ id: idUuid(999_002), invoice_id: invoices[0].id, deskripsi: "Gratis", qty: 1, harga: 0, hpp: 10, bmhp_components: komp(10), service_performers: null as never });
  return { invoices, invoice_items };
}
const rpcInvoice = (invoices: Record<string, unknown>[]) => (args: Record<string, unknown>) => {
  const hasil = invoices.filter((i) => String(i.created_at) >= String(args.p_from) && String(i.created_at) <= String(args.p_to) && (!args.p_branch_id || (i.visits as { branch_id: string }).branch_id === args.p_branch_id));
  return { data: { n_invoice: hasil.length, n_item: 0, invoices: hasil, items: [], demo: [], racikan: [], refunds: [] }, error: null };
};

describe("muatBarisBmhp", () => {
  it("jalur lama (tanpa fungsi cepat): membaca >1000 baris lengkap, hanya baris BMHP dengan harga > 0", async () => {
    const d = dunia(1300);
    const { client, catatan } = bikinKlienTiruan(d);
    const hasil = await muatBarisBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "");
    expect(hasil).toHaveLength(1300);
    expect(new Set(hasil.map((h) => h.id)).size).toBe(1300);
    expect(hasil[0]).toMatchObject({ tanggal: "2026-11-10", item: "Item 0", qty: 1, harga: 100000, hpp: 75000 });
    // 1300 invoice = 3 halaman 500; item dibaca per 100 id invoice
    expect(catatan.filter((c) => c.table === "invoices").length).toBeGreaterThanOrEqual(3);
    const itemQ = catatan.filter((c) => c.table === "invoice_items");
    expect(itemQ.length).toBeGreaterThanOrEqual(13);
    expect(itemQ.every((c) => c.filters.some((f) => f.startsWith("bmhp_components not is")) && c.filters.some((f) => f.startsWith("harga>0")))).toBe(true);
  });
  it("jalur cepat: invoice dari fungsi database, item per 100 id; cabang diteruskan", async () => {
    const d = dunia(250, 2);
    const { client, catatan, catatanRpc } = bikinKlienTiruan({ invoices: d.invoices, invoice_items: d.invoice_items }, { laporan_invoice_klinik: rpcInvoice(d.invoices) });
    const semua = await muatBarisBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "");
    expect(semua).toHaveLength(500);
    expect(catatanRpc.every((c) => c.args.p_dengan_item === false)).toBe(true);
    expect(catatan.filter((c) => c.table === "invoices")).toHaveLength(0);
    const bogor = await muatBarisBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "b2");
    expect(bogor).toHaveLength(250);
    expect(new Set(bogor.map((b) => b.cabang))).toEqual(new Set(["Bogor"]));
  });
  it("cabang: jalur lama menyaring di query", async () => {
    const d = dunia(10);
    const { client } = bikinKlienTiruan(d);
    const hasil = await muatBarisBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "b1");
    expect(hasil.length).toBe(5);
    expect(hasil.every((h) => h.cabang === "Granada")).toBe(true);
  });
  it("invoice batal tidak ikut", async () => {
    const d = dunia(4);
    (d.invoices[1] as { voided_at: string | null }).voided_at = "2026-11-11T00:00:00+00:00";
    const { client } = bikinKlienTiruan(d);
    expect(await muatBarisBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "")).toHaveLength(3);
  });
  it("gagal keras bila database memberi galat atau hitungan berubah (tidak pernah data terpotong)", async () => {
    const d = dunia(5);
    const { client } = bikinKlienTiruan(d);
    const rusak = { ...client, from: (t: string) => {
      if (t !== "invoice_items") return client.from(t);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "not", "gt", "order"]) q[m] = () => q;
      q.range = async () => ({ data: null, count: null, error: { message: "timeout statement" } });
      return q;
    } };
    await expect(muatBarisBmhp(rusak as unknown as Klien, "2026-11-01", "2026-11-30", "")).rejects.toThrow(/Data laporan gagal dibaca/);
  });
  it("hitungan pasti berubah di tengah pembacaan = galat, bukan data terpotong", async () => {
    const d = dunia(5);
    const { client } = bikinKlienTiruan(d);
    const terpotong = { ...client, from: (t: string) => {
      if (t !== "invoice_items") return client.from(t);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "in", "not", "gt", "order"]) q[m] = () => q;
      q.range = async () => ({ data: [], count: 7, error: null });
      return q;
    } };
    await expect(muatBarisBmhp(terpotong as unknown as Klien, "2026-11-01", "2026-11-30", "")).rejects.toThrow(/berubah atau terpotong/);
  });
  it("rentang lebih dari 93 hari ditolak sebelum membaca apa pun", async () => {
    const { client, catatan } = bikinKlienTiruan(dunia(1));
    await expect(muatBarisBmhp(client as unknown as Klien, "2026-01-01", "2026-11-30", "")).rejects.toThrow(/maksimal 93 hari/);
    expect(catatan).toHaveLength(0);
  });
  it("muatAnomaliBmhp menerapkan filter di atas data lengkap", async () => {
    const { client } = bikinKlienTiruan(dunia(20));
    const r = await muatAnomaliBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "", { persenMin: 80, denganVaksin: false, kelompok: "semua", cari: "", dokter: "", urut: "persen_tinggi" });
    expect(r.totalBarisBmhp).toBe(20);
    expect(r.baris).toHaveLength(0);
    const r2 = await muatAnomaliBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "", { persenMin: 70, denganVaksin: false, kelompok: "semua", cari: "", dokter: "", urut: "persen_tinggi" });
    expect(r2.baris).toHaveLength(20);
    const semua = await muatAnomaliBmhp(client as unknown as Klien, "2026-11-01", "2026-11-30", "", { persenMin: 0, denganVaksin: true, kelompok: "semua", cari: "", dokter: "", urut: "hpp_tinggi" });
    expect(semua.baris).toHaveLength(20); // bawaan baru: semua baris BMHP, jumlahnya sama dengan hitungan pembacaan lengkap
    expect(semua.baris.length).toBe(semua.totalBarisBmhp);
  });
});
