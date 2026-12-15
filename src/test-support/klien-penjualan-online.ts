// Pembantu uji: klien Supabase tiruan untuk daftar Penjualan Online (sales + sale_items tersemat) dengan filter
// eq/is/not/gte/lt, order, limit, range, count exact (+head), profiles.maybeSingle dan cash_accounts; mencatat tiap permintaan.
export type OrderTiruan = {
  id: string; no_struk?: string | null; total: number; komisi?: number; channel: string | null; voided_at: string | null; created_at: string;
  marketplace_status: string | null; buyer_name?: string | null; external_ref?: string | null; branch_id?: string | null; branches?: { name: string } | null;
  sale_items: Record<string, unknown>[];
};
export type CatatanKlien = { tabel: string; select: string; filters: string[]; range: [number, number] | null; limit: number | null; head: boolean };

export const orderTiruan = (n: number, o: Partial<OrderTiruan> = {}): OrderTiruan => ({
  id: `s${String(n).padStart(5, "0")}`, no_struk: `ONL-${n}`, total: 20000, komisi: 0, channel: "Shopee", voided_at: null, created_at: "2026-12-05T03:00:00Z",
  marketplace_status: "piutang", buyer_name: "pembeli", external_ref: `EXT${n}`,
  sale_items: [{ item_id: n % 2 ? "i1" : "i2", nama: n % 2 ? "Bolt" : "Jio", satuan: "pcs", qty: 2, harga: 10000, items: { code: n % 2 ? "BOLT" : "JIO" } }], ...o,
});

// maxRows meniru batas PostgREST `max_rows` (supabase/config.toml = 1000): hasil dipotong diam-diam, count tetap jumlah sebenarnya.
// Bawaan 1000 = perilaku Production; `null` = tanpa batas.
export function klienPenjualanOnline(tabel: OrderTiruan[], opsi: { galatRingkasan?: boolean; ubahSetelahHalamanPertama?: boolean; maxRows?: number | null; galatPiutang?: boolean; profil?: { role: string; is_active: boolean } | null; user?: boolean } = {}) {
  const catatan: CatatanKlien[] = [];
  let panggilanOrder = 0;
  const db = {
    auth: { getUser: async () => ({ data: { user: opsi.user === false ? null : { id: "u1" } }, error: null }) },
    from(nama: string) {
      const f: ((o: OrderTiruan) => boolean)[] = []; const teks: string[] = [];
      let select = ""; let head = false; let range: [number, number] | null = null; let limit: number | null = null; let urut: { k: string; naik: boolean } = { k: "id", naik: true };
      const v = (o: OrderTiruan, k: string) => (o as unknown as Record<string, unknown>)[k];
      const q: Record<string, unknown> = {
        select: (k: string, o?: { head?: boolean }) => { select = k; head = !!o?.head; return q; },
        eq: (k: string, x: unknown) => { teks.push(`${k}=${String(x)}`); f.push((o) => v(o, k) === x); return q; },
        is: (k: string, x: null) => { teks.push(`${k} is null`); f.push((o) => (v(o, k) ?? null) === x); return q; },
        not: (k: string, _op: string, x: null) => { teks.push(`${k} not null`); f.push((o) => (v(o, k) ?? null) !== x); return q; },
        gte: (k: string, x: string) => { teks.push(`${k}>=${x}`); f.push((o) => new Date(String(v(o, k))).getTime() >= new Date(x).getTime()); return q; },
        lt: (k: string, x: string) => { teks.push(`${k}<${x}`); f.push((o) => new Date(String(v(o, k))).getTime() < new Date(x).getTime()); return q; },
        order: (k: string, o?: { ascending?: boolean }) => { urut = { k, naik: o?.ascending !== false }; return q; },
        limit: (n: number) => { limit = n; return q; },
        range: (a: number, z: number) => { range = [a, z]; return run(); },
        maybeSingle: async () => ({ data: nama === "profiles" ? (opsi.profil === undefined ? { role: "OWNER", is_active: true } : opsi.profil) : null, error: null }),
      };
      const run = async () => {
        catatan.push({ tabel: nama, select, filters: teks, range, limit, head });
        if (nama === "cash_accounts") return { data: [], count: 0, error: null };
        if (nama !== "sales") return { data: [], count: 0, error: null };
        const ringkasan = select.includes("sale_items(");
        if (opsi.galatRingkasan && ringkasan) return { data: null, count: null, error: { message: "boom" } };
        if (opsi.galatPiutang && !ringkasan && !head && range && teks.includes("marketplace_status=piutang")) return { data: null, count: null, error: { message: "boom" } };
        if (ringkasan || head) panggilanOrder++;
        let cocok = tabel.filter((o) => f.every((fn) => fn(o)))
          .sort((a, b) => { const x = String(v(a, urut.k)), y = String(v(b, urut.k)); return (x < y ? -1 : x > y ? 1 : 0) * (urut.naik ? 1 : -1); });
        if (opsi.ubahSetelahHalamanPertama && panggilanOrder > 2) cocok = cocok.slice(1);
        let potong = range ? cocok.slice(range[0], range[1] + 1) : limit !== null ? cocok.slice(0, limit) : cocok;
        const batas = opsi.maxRows === undefined ? 1000 : opsi.maxRows;
        if (batas !== null) potong = potong.slice(0, batas);
        return { data: head ? null : potong.map((o) => (select.includes("sale_items(") ? o : { ...o, sale_items: undefined })), count: cocok.length, error: null };
      };
      (q as { then: unknown }).then = (res: (x: unknown) => unknown, rej?: (x: unknown) => unknown) => run().then(res, rej);
      return q;
    },
  };
  return { db, catatan };
}
