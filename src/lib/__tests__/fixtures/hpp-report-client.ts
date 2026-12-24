import type { SupabaseClient } from "@supabase/supabase-js";
export type Row = Record<string, unknown>;
export function clientFixture(options: { role?: string; active?: boolean; modules?: Row[]; tables?: Record<string, Row[]>; errorTable?: string; deniedBranch?: string; anonymous?: boolean;
  averageMode?: boolean; methodError?: { code: string; message: string };
  serverCap?: number; missingCountTable?: string;
  /** Jawaban tiruan RPC bernama (mis. hpp_nilai_persediaan_allowed); `throws` = klien melempar. Nama lain tetap berperilaku seperti semula. */
  rpcResults?: Record<string, { data: unknown; error: unknown } | { throws: true }>; beforeRead?: (table: string, occurrence: number, tables: Record<string, Row[]>) => void } = {}) {
  const records: { table: string; method: string; args: unknown[] }[] = [];
  const tables: Record<string, Row[]> = {
    profiles: [{ id: "u", role: options.role ?? "OWNER", is_active: options.active ?? true }], role_modules: options.modules ?? [],
    branches: [{ id: "b1", name: "Satu" }, { id: "b2", name: "Dua" }],
    warehouses: [{ id: "w1", branch_id: "b1", name: "VET lama", code: "V", type: "VET", is_active: false }],
    stock: [{ id: "s", warehouse_id: "w1", item_id: "i", qty: 3 }],
    stock_layers: [{ id: "l", warehouse_id: "w1", item_id: "i", qty_left: 3, unit_cost: 50 }],
    items: [{ id: "i", code: "SKU", name: "Obat lama", unit: "ml", is_active: false }],
    ...options.tables,
  };
  // Laporan penjualan per barang / tenaga penjual membaca dokumen induk (invoices, sales, sales_invoices) lebih dulu lalu itemnya
  // per id induk. Fixture lama menaruh induk di dalam baris item (`invoices: {...}`, `sales: {...}`, `sales_invoices: {...}`):
  // turunkan tabel induk dan kolom penghubung dari sana supaya fixture itu tetap dapat dibaca. Tidak berlaku bila tabel induk diberikan sendiri.
  for (const { item, induk, fk } of [
    { item: "invoice_items", induk: "invoices", fk: "invoice_id" },
    { item: "sale_items", induk: "sales", fk: "sale_id" },
    { item: "sales_invoice_items", induk: "sales_invoices", fk: "invoice_id" },
  ]) {
    const tertanam = (tables[item] ?? []).filter(row => row[induk] && typeof row[induk] === "object" && !Array.isArray(row[induk]));
    if (options.tables?.[induk] || !tertanam.length) continue;
    const unique = new Map<unknown, Row>();
    for (const row of tertanam) { const parent = row[induk] as Row; unique.set(parent.id ?? parent, parent); }
    tables[induk] = [...unique.values()];
    tables[item] = tables[item].map(row => row[induk] && typeof row[induk] === "object" && !Array.isArray(row[induk])
      ? { [fk]: (row[induk] as Row).id, ...row } : row);
  }
  const nested = (row: Row, key: string): unknown => key.split(".").reduce<unknown>((value, part) => (value as Row | null)?.[part], row);
  const reads = new Map<string,number>();
  const rpcCalls: string[] = [];
  const client = {
    auth: { getUser: async () => ({ data: { user: options.anonymous ? null : { id: "u" } }, error: null }) },
    from: (table: string) => {
      const occurrence = (reads.get(table) ?? 0) + 1;
      reads.set(table,occurrence);
      options.beforeRead?.(table,occurrence,tables);
      let data = [...(tables[table] ?? [])]; let single = false;
      let countRequested = false;
      let range: [number,number] | undefined;
      const ordering: string[] = [];
      const query: Record<string, unknown> = {};
      for (const method of ["select","eq","in","gt","lt","gte","lte","is","not","order","range","limit","maybeSingle"]) {
        query[method] = (...args: unknown[]) => {
          records.push({ table, method, args });
          const key = String(args[0]);
          if (method === "select") countRequested ||= (args[1] as { count?: string } | undefined)?.count === "exact";
          if (method === "eq" || method === "is") data = data.filter(row => nested(row,key) === args[1]);
          if (method === "in") data = data.filter(row => (args[1] as unknown[]).includes(nested(row,key)));
          if (method === "not") data = data.filter(row => nested(row,key) !== args[2]);
          // Tanggal (YYYY-MM-DD) dibandingkan sebagai teks; angka sebagai angka.
          const sebagaiTeks = typeof args[1] === "string" && Number.isNaN(Number(args[1]));
          if (method === "gt") data = data.filter(row => sebagaiTeks ? String(nested(row,key)) > String(args[1]) : Number(nested(row,key)) > Number(args[1]));
          if (method === "lt") data = data.filter(row => Number(nested(row,key)) < Number(args[1]));
          if (method === "gte") data = data.filter(row => String(nested(row,key)) >= String(args[1]));
          if (method === "lte") data = data.filter(row => String(nested(row,key)) <= String(args[1]));
          if (method === "order") ordering.push(key);
          if (method === "range") range = [Number(args[0]),Number(args[1])];
          if (method === "limit") range = [0,Number(args[0])-1];
          if (method === "maybeSingle") single = true;
          return query;
        };
      }
      query.then = (resolve: (value: unknown) => unknown) => {
        data.sort((a,b) => {
          for (const key of ordering) {
            const x = nested(a,key), y = nested(b,key);
            const compared = x === y ? 0 : typeof x === "number" && typeof y === "number" ? x-y : String(x) < String(y) ? -1 : 1;
            if (compared) return compared;
          }
          return 0;
        });
        const count = countRequested && options.missingCountTable !== table ? data.length : null;
        const paged = range ? data.slice(range[0],range[1]+1) : data;
        const capped = options.serverCap ? paged.slice(0,options.serverCap) : paged;
        return Promise.resolve({ data: single ? capped[0] ?? null : capped, count,
          error: options.errorTable === table ? { message: "read failed" } : null }).then(resolve);
      };
      return query;
    },
    rpc: (name: string, args: { b: string; p_invoice_item_ids?: string[] }) => {
      rpcCalls.push(name);
      const tiruan = options.rpcResults?.[name];
      if (tiruan) { if ("throws" in tiruan) throw new Error("rpc down"); return Promise.resolve(tiruan); }
      if (name === "inventory_is_average") return Promise.resolve({ data: options.averageMode ?? false, error: options.methodError ?? null });
      if (name === "user_can_access_branch") return Promise.resolve({ data: args.b !== options.deniedBranch, error: null });
      // Database tiruan ini belum punya fungsi baca laporan struk kasir: pembaca menjatuhkan diri ke jalur tabel (seperti database sebelum migrasi).
      if (name === "laporan_struk_kasir") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.laporan_struk_kasir in the schema cache" } });
      if (name === "laporan_invoice_klinik") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.laporan_invoice_klinik in the schema cache" } });
      if (name === "laporan_anamnesa") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.laporan_anamnesa in the schema cache" } });
      if (name === "laporan_persediaan_lapisan") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.laporan_persediaan_lapisan in the schema cache" } });
      if (name === "laporan_persediaan_buku_besar") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.laporan_persediaan_buku_besar in the schema cache" } });
      if (!(name in tables) && options.errorTable !== name) {
        const missing = { select: () => missing, order: () => missing, range: async () => ({ data: null, count: null, error: { code: "PGRST202", message: "missing function" } }) };
        return missing;
      }
      return client.from(name).select("*", { count: "exact" }).in("invoice_item_id", args.p_invoice_item_ids ?? []);
    },
  } as unknown as SupabaseClient;
  return { client, records, rpcCalls };
}
