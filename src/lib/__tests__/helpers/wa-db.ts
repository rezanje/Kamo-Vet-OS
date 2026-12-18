type Row = Record<string, unknown>;
type Failure = { code?: string; message: string };

/** Fictional Supabase query fixture: pages, counts, persisted log status and uniqueness. */
export function waDatabase(tables: Record<string, Row[]> = {}, failures: {
  read?: Record<string, Failure>;
  page?: { table: string; from: number; error: Failure };
  insert?: Failure;
  update?: Failure;
  hideUpdatedRow?: boolean;
  count?: Record<string, number | null>;
  /** Gerbang kirim (rpc wa_cek_kirim): nomor -> kode penahan (STOP_NOMOR, ...); `error` = pemeriksaan gagal; `tandaiError` = wa_log_tandai gagal. */
  gerbang?: { tahan?: Record<string, string>; error?: Failure; tandaiError?: Failure; siapkanError?: Failure };
} = {}) {
  const logs: Row[] = [];
  const reads: { table: string; from: number; to?: number }[] = [];
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const outbox: Row[] = [];
  const digit = (v: unknown) => String(v ?? "").replace(/\D/g, "").replace(/^0/, "62");
  return {
    logs, reads, rpcCalls, outbox,
    async rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      if (name === "wa_cek_kirim") {
        if (failures.gerbang?.error) return { data: null, error: failures.gerbang.error };
        const kode = failures.gerbang?.tahan?.[digit(args.p_phone)];
        return { data: kode ? { boleh: false, kode } : { boleh: true, kode: "OK" }, error: null };
      }
      if (name === "wa_log_tandai") {
        if (failures.gerbang?.tandaiError || failures.update) return { data: null, error: failures.gerbang?.tandaiError ?? failures.update };
        const log = logs.find((row) => row.id === args.p_log);
        if (!log || failures.hideUpdatedRow) return { data: null, error: { message: "WA_LOG_TIDAK_ADA" } };
        Object.assign(log, args.p_status === "sent" ? { status: "sent", sent_at: "x", provider: args.p_provider, provider_message_id: args.p_message_id, sender_session_id: args.p_session }
          : { status: "failed", error: args.p_error, provider: args.p_provider, provider_message_id: args.p_message_id, sender_session_id: args.p_session });
        return { data: null, error: null };
      }
      if (name === "wa_antrian_siapkan") {
        // Cermin fungsi database: gerbang STOP, nomor valid, kunci anti-ganda; hanya membuat DRAF (tidak ada pengiriman).
        if (failures.gerbang?.siapkanError) return { data: null, error: failures.gerbang.siapkanError };
        let dibuat = 0, duplikat = 0, ditahan = 0;
        for (const item of args.p_items as Row[]) {
          if (failures.gerbang?.tahan?.[digit(item.phone)] || !/^628\d{7,12}$/.test(digit(item.phone))) { ditahan++; continue; }
          if (outbox.some((row) => row.idempotency_key === item.idempotency_key)) { duplikat++; continue; }
          outbox.push({ ...item, id: `ob-${outbox.length + 1}`, status: "draf" }); dibuat++;
        }
        return { data: { dibuat, duplikat, ditahan, kedaluwarsa: 0 }, error: null };
      }
      return { data: null, error: { message: `rpc ${name} tidak dikenal` } };
    },
    from(table: string) {
      let from = 0, to: number | undefined;
      let inserted: Row | undefined, update: Row | undefined;
      let id: unknown, counted = false, ordered = false;
      const result = () => {
        if (inserted) {
          if (failures.insert) return { data: null, error: failures.insert, count: null };
          if (logs.some((row) => row.idempotency_key === inserted!.idempotency_key)) {
            return { data: null, error: { code: "23505", message: "duplicate event" }, count: null };
          }
          const log = { ...inserted, id: `log-${logs.length + 1}`, status: "queued" };
          logs.push(log);
          return { data: [log], error: null, count: null };
        }
        if (update) {
          if (failures.update) return { data: null, error: failures.update, count: null };
          const log = logs.find((row) => row.id === id);
          if (log) Object.assign(log, update);
          return { data: log && !failures.hideUpdatedRow ? [log] : [], error: null, count: null };
        }
        reads.push({ table, from, to });
        const error = failures.read?.[table] ?? (failures.page?.table === table && failures.page.from === from ? failures.page.error : null);
        if (error) return { data: null, error, count: null };
        const source = table === "whatsapp_message_log" ? logs : tables[table] ?? [];
        const rows = ordered ? [...source].sort((a, b) => String(a.id).localeCompare(String(b.id))) : source;
        const count = counted ? (failures.count && table in failures.count ? failures.count[table] : rows.length) : null;
        // The ordinary unpaged response follows Supabase's default row cap.
        return { data: rows.slice(from, to === undefined ? 1000 : to + 1), error: null, count };
      };
      const query = {
        select: (_fields?: string, options?: { count?: string }) => { counted = options?.count === "exact"; return query; },
        eq: (field: string, value: unknown) => { if (field === "id") id = value; return query; },
        order: () => { ordered = true; return query; },
        range: (start: number, end: number) => { from = start; to = end; return query; },
        insert: (value: Row) => { inserted = value; return query; },
        update: (value: Row) => { update = value; return query; },
        maybeSingle: async () => { const r = result(); return { ...r, data: r.data?.[0] ?? null }; },
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
      };
      return query;
    },
  };
}
