import { describe, expect, it } from "vitest";
import { BATAS_TERTUNDA_DETIK, batalkanTransaksiTertunda, muatTransaksiTertunda } from "../transaksi-tertunda";

// Struk setengah jadi: kepala struk + baris sudah tersimpan, tetapi stok/jurnal/pembayaran belum difinalkan
// (payment_plan terisi, payments_finalized_at kosong). Struk begini memblokir tutup shift
// ("Pembayaran masih diproses") dan tidak bisa difinalkan lintas hari (tanggal pengeluaran stok harus hari ini).
// Kasus nyata: POS-20261216-0073-RDGF, Kamo Petshop Cimanggu, Rp22.000.

type Call = [string, ...unknown[]];

function fakeClient(opts: { select?: unknown[]; deleted?: unknown[]; selectError?: string; deleteError?: string }) {
  const calls: Call[] = [];
  const chain = (kind: "select" | "delete") => {
    const q: Record<string, unknown> = {};
    for (const m of ["eq", "is", "not", "lte", "order"]) q[m] = (...a: unknown[]) => { calls.push([`${kind}.${m}`, ...a]); return q; };
    q.select = (...a: unknown[]) => { calls.push([`${kind}.select`, ...a]); return q; };
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(
      kind === "select"
        ? { data: opts.select ?? [], error: opts.selectError ? { message: opts.selectError } : null }
        : { data: opts.deleted ?? [], error: opts.deleteError ? { message: opts.deleteError } : null },
    ).then(resolve);
    return q;
  };
  const client = {
    from(table: string) {
      calls.push(["from", table]);
      return { select: (...a: unknown[]) => { calls.push(["select", ...a]); return chain("select"); }, delete: () => { calls.push(["delete"]); return chain("delete"); } };
    },
  };
  return { client, calls };
}

const rowTertunda = {
  id: "sale-1", cashier_id: "kasir-a", no_struk: "POS-20261216-0073-RDGF", total: "22000", metode_bayar: "Tunai", created_at: "2026-12-16T12:40:39.267711+00:00",
  sale_items: [{ nama: "ANC Can Kitten 400g", qty: 1 }, { nama: "Whiskas Pouch Junior", qty: 1 }],
};

describe("muatTransaksiTertunda", () => {
  it("hanya struk shift ini milik kasir ini yang berencana bayar tapi belum final dan belum dibatalkan", async () => {
    const { client, calls } = fakeClient({ select: [rowTertunda] });
    const hasil = await muatTransaksiTertunda(client, { shiftId: "shift-1", cashierId: "kasir-a", sekarang: new Date("2026-12-17T02:00:00Z") });
    expect(calls).toContainEqual(["from", "sales"]);
    expect(calls).toContainEqual(["select.eq", "shift_id", "shift-1"]);
    // semua struk menggantung di shift terlihat (nota kasir lain read-only); pemilik dibedakan lewat milikSendiri
    expect(calls).not.toContainEqual(["select.eq", "cashier_id", "kasir-a"]);
    expect(calls).toContainEqual(["select.not", "payment_plan", "is", null]);
    expect(calls).toContainEqual(["select.is", "payments_finalized_at", null]);
    expect(calls).toContainEqual(["select.is", "voided_at", null]);
    expect(hasil).toEqual([{
      id: "sale-1", noStruk: "POS-20261216-0073-RDGF", total: 22000, metode: "Tunai", dibuat: "2026-12-16T12:40:39.267711+00:00",
      barang: ["ANC Can Kitten 400g ×1", "Whiskas Pouch Junior ×1"], milikSendiri: true, bolehDibatalkan: true,
    }]);
  });

  it("struk menggantung milik kasir lain tampil tapi tidak boleh dibatalkan dari sini", async () => {
    const { client } = fakeClient({ select: [{ ...rowTertunda, cashier_id: "kasir-b" }] });
    const [t] = await muatTransaksiTertunda(client, { shiftId: "shift-1", cashierId: "kasir-a", sekarang: new Date("2026-12-17T02:00:00Z") });
    expect(t.milikSendiri).toBe(false);
    expect(t.bolehDibatalkan).toBe(false);
  });

  it("struk yang baru dibuat (< batas) ditandai belum boleh dibatalkan: mungkin checkout lain masih berjalan", async () => {
    const { client } = fakeClient({ select: [{ ...rowTertunda, created_at: "2026-12-17T01:59:30Z" }] });
    const [t] = await muatTransaksiTertunda(client, { shiftId: "shift-1", cashierId: "kasir-a", sekarang: new Date("2026-12-17T02:00:00Z") });
    expect(BATAS_TERTUNDA_DETIK).toBeGreaterThanOrEqual(60);
    expect(t.bolehDibatalkan).toBe(false);
  });

  it("gagal baca = error terlihat, bukan daftar kosong yang menyembunyikan struk macet", async () => {
    const { client } = fakeClient({ selectError: "boom" });
    await expect(muatTransaksiTertunda(client, { shiftId: "s", cashierId: "k", sekarang: new Date() })).rejects.toThrow(/Transaksi tertunda gagal dimuat/);
  });
});

describe("batalkanTransaksiTertunda", () => {
  const sekarang = new Date("2026-12-17T02:00:00Z");

  it("menghapus kepala struk lewat jalur resmi (DELETE oleh kasir pemilik) dengan syarat belum final dikunci di WHERE", async () => {
    const { client, calls } = fakeClient({ deleted: [{ id: "sale-1" }] });
    const hasil = await batalkanTransaksiTertunda(client, { saleId: "sale-1", shiftId: "shift-1", cashierId: "kasir-a", sekarang });
    expect(hasil).toEqual({ ok: true });
    expect(calls).toContainEqual(["from", "sales"]);
    expect(calls).toContainEqual(["delete"]);
    expect(calls).toContainEqual(["delete.eq", "id", "sale-1"]);
    expect(calls).toContainEqual(["delete.eq", "shift_id", "shift-1"]);
    expect(calls).toContainEqual(["delete.eq", "cashier_id", "kasir-a"]);
    expect(calls).toContainEqual(["delete.not", "payment_plan", "is", null]);
    expect(calls).toContainEqual(["delete.is", "payments_finalized_at", null]);
    expect(calls).toContainEqual(["delete.lte", "created_at", new Date(sekarang.getTime() - BATAS_TERTUNDA_DETIK * 1000).toISOString()]);
  });

  it("tidak ada baris terhapus (sudah final / bukan milik kasir / terlalu baru) = ditolak dengan pesan jelas, tidak pura-pura berhasil", async () => {
    const { client } = fakeClient({ deleted: [] });
    const hasil = await batalkanTransaksiTertunda(client, { saleId: "sale-1", shiftId: "shift-1", cashierId: "kasir-a", sekarang });
    expect(hasil.ok).toBe(false);
    if (!hasil.ok) expect(hasil.error).toMatch(/tidak dapat dibatalkan|sudah selesai|baru/i);
  });

  it("galat database diteruskan apa adanya (mis. jurnal sudah diposting)", async () => {
    const { client } = fakeClient({ deleteError: "Jurnal penjualan sudah diposting" });
    const hasil = await batalkanTransaksiTertunda(client, { saleId: "sale-1", shiftId: "shift-1", cashierId: "kasir-a", sekarang });
    expect(hasil).toEqual({ ok: false, error: "Jurnal penjualan sudah diposting" });
  });

  it("id kosong ditolak tanpa menyentuh database", async () => {
    const { client, calls } = fakeClient({});
    const hasil = await batalkanTransaksiTertunda(client, { saleId: "", shiftId: "shift-1", cashierId: "kasir-a", sekarang });
    expect(hasil.ok).toBe(false);
    expect(calls).toEqual([]);
  });
});
