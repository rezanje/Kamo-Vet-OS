import { describe, expect, it } from "vitest";
import { muatBatalNota, petunjukBatal, urutkanMutasi } from "@/lib/kartu-stok-batal";
import { susunKartuStok, type Mutasi } from "@/lib/kartu-stok";

// Fictional ids only.
const BATAL = "1d528f0b-cb8e-48ef-9db3-9d5c7a986121";
const BATAL_BIASA = "2c420dd1-6501-4684-a129-118434a82b89";
const LAMA = "922999ea-36b4-4715-8afd-263b4247b773";
const BARU = "94721b3a-0d52-411c-b6ed-ddcb2384ea95";
const BIASA = "46ca87d9-ccda-412f-b54a-91f97ac50d03";

type Docs = Record<string, Record<string, unknown>[] | "error">;
function fakeClient(docs: Docs, dibaca: string[] = []) {
  return {
    from(tabel: string) {
      let kolom = "", nilai: string[] = [];
      const q = {
        select: () => q,
        in: (c: string, v: string[]) => { kolom = c; nilai = v; return q; },
        then(resolve: (v: unknown) => unknown) {
          dibaca.push(tabel);
          const d = docs[tabel];
          if (d === "error" || d === undefined) return Promise.resolve({ data: null, error: { message: "denied" } }).then(resolve);
          return Promise.resolve({ data: d.filter((r) => nilai.includes(String(r[kolom]))), error: null }).then(resolve);
        },
      };
      return q;
    },
  };
}
const docsLengkap = (): Docs => ({
  sale_cancellations: [{ id: BATAL, sale_id: LAMA }, { id: BATAL_BIASA, sale_id: BIASA }],
  sale_edits: [{ cancellation_id: BATAL, old_sale_id: LAMA, new_sale_id: BARU }],
  sales: [
    { id: LAMA, no_struk: "POS-20261216-0063-XEVX" }, { id: BARU, no_struk: "POS-20261216-0063-XEVX-U1" },
    { id: BIASA, no_struk: "POS-20261120-0006-FAT0" },
  ],
});

describe("urutkanMutasi — urutan kejadian sebenarnya", () => {
  const m = (id: string, created_at: string, source: string, qty: number, source_ref: string | null = null): Mutasi & { id: string } => ({
    id, tanggal: "2026-12-16", created_at, qty, unit_cost: 1, source, source_ref, gudang: "WH_CMGG",
  });

  it("puts the cancellation before the replacement written in the same transaction, even if the replacement has the smaller id", () => {
    const urut = urutkanMutasi([
      m("02aa", "2026-12-16T10:37:09.504253+00:00", "sale", -1, "POS-0063-XEVX"),
      m("02ab", "2026-12-16T11:52:28.070095+00:00", "sale", -2, "POS-0063-XEVX-U1"),
      m("f251", "2026-12-16T11:52:28.070095+00:00", "sale-void", 1, BATAL),
    ]);
    expect(urut.map((x) => x.source_ref)).toEqual(["POS-0063-XEVX", BATAL, "POS-0063-XEVX-U1"]);
  });

  it("still orders by date and time first and keeps the stored (id) order for other ties", () => {
    const urut = urutkanMutasi([
      { ...m("b", "2026-12-16T09:00:00+00:00", "sale", -1, "B"), tanggal: "2026-12-17" },
      m("a2", "2026-12-16T09:00:00+00:00", "purchase", 5, "A2"),
      m("a1", "2026-12-16T09:00:00+00:00", "purchase", 5, "A1"),
      m("v", "2026-12-16T08:00:00+00:00", "sale-void", 1, BATAL),
    ]);
    // v is earlier by time; a2 before a1 = the order given (the database already sorted ties by id); B is a later date.
    expect(urut.map((x) => x.id)).toEqual(["v", "a2", "a1", "b"]);
  });

  it("does not change the final balance or the set of rows — display order only", () => {
    const rows = [
      m("02aa", "2026-12-16T10:37:09+00:00", "sale", -1, "X"),
      m("02ab", "2026-12-16T11:52:28+00:00", "sale", -2, "U1"),
      m("f251", "2026-12-16T11:52:28+00:00", "sale-void", 1, BATAL),
    ];
    const lama = susunKartuStok(133, rows);
    const baru = susunKartuStok(133, urutkanMutasi(rows));
    expect(baru[baru.length - 1].saldo).toBe(lama[lama.length - 1].saldo);
    expect(baru[baru.length - 1].saldo).toBe(131);
    expect(baru.map((r) => r.saldo)).toEqual([132, 133, 131]);
    expect(baru).toHaveLength(3);
  });
});

describe("muatBatalNota — nomor nota dari id pembatalan", () => {
  const baris = [{ source: "sale-void", source_ref: BATAL }, { source: "sale-void", source_ref: BATAL }, { source: "sale", source_ref: "POS-1" }];

  it("maps an edit cancellation to the cancelled receipt number, its link, and the replacement receipt", async () => {
    const hasil = await muatBatalNota(fakeClient(docsLengkap()), baris);
    expect(hasil.get(BATAL)).toEqual({
      noNota: "POS-20261216-0063-XEVX", href: `/penjualan/${LAMA}`,
      diubah: true, penggantiNo: "POS-20261216-0063-XEVX-U1", penggantiHref: `/penjualan/${BARU}`,
    });
    expect(petunjukBatal(hasil.get(BATAL)!)).toBe("Pembatalan nota karena diubah → digantikan POS-20261216-0063-XEVX-U1");
  });

  it("a plain cancellation (no edit) shows the receipt number but no 'diubah' hint", async () => {
    const hasil = await muatBatalNota(fakeClient(docsLengkap()), [{ source: "sale-void", source_ref: BATAL_BIASA }]);
    expect(hasil.get(BATAL_BIASA)).toEqual({ noNota: "POS-20261120-0006-FAT0", href: `/penjualan/${BIASA}`, diubah: false, penggantiNo: null, penggantiHref: null });
    expect(petunjukBatal(hasil.get(BATAL_BIASA)!)).toBeNull();
  });

  it("says 'karena diubah' alone when the replacement receipt cannot be read", async () => {
    const docs = docsLengkap();
    docs.sales = (docs.sales as Record<string, unknown>[]).filter((r) => r.id !== BARU);
    const hasil = await muatBatalNota(fakeClient(docs), baris);
    expect(petunjukBatal(hasil.get(BATAL)!)).toBe("Pembatalan nota karena diubah");
    expect(hasil.get(BATAL)!.penggantiHref).toBeNull();
  });

  it("reads nothing when no cancellation row is shown", async () => {
    const dibaca: string[] = [];
    const hasil = await muatBatalNota(fakeClient(docsLengkap(), dibaca), [{ source: "sale", source_ref: "POS-1" }, { source: "saldo-awal-accurate", source_ref: BATAL }]);
    expect(hasil.size).toBe(0);
    expect(dibaca).toEqual([]);
  });

  it("fails soft: an unreadable table leaves the row without a mapping instead of throwing", async () => {
    const hasil = await muatBatalNota(fakeClient({ ...docsLengkap(), sale_cancellations: "error" }), baris);
    expect(hasil.size).toBe(0);
    const tanpaEdit = await muatBatalNota(fakeClient({ ...docsLengkap(), sale_edits: "error" }), baris);
    expect(tanpaEdit.get(BATAL)).toMatchObject({ noNota: "POS-20261216-0063-XEVX", diubah: false });
  });
});
