type Rel<T> = T | T[] | null;
const one = <T,>(value: Rel<T>): T | null => (Array.isArray(value) ? (value[0] ?? null) : value);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { from: (table: string) => any };

const CHUNK = 100;
const chunks = <T,>(xs: T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
};

/** journal_id → "110209 · Bank BCA". Gagal baca (hak akses jurnal) = kosong; halaman tetap tampil. */
export async function loadPaymentAccounts(supabase: Client, journalIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (journalIds.length === 0) return out;
  try {
    const [pages, accounts] = await Promise.all([
      Promise.all(chunks(journalIds).map((ids) => supabase.from("journal_lines").select("entry_id,credit,coa_accounts(code)").in("entry_id", ids).gt("credit", 0))),
      supabase.from("cash_accounts").select("coa_code,nama"),
    ]);
    if (accounts.error || pages.some((p: { error: unknown }) => p.error)) return out;
    const names = new Map<string, string>();
    for (const a of (accounts.data ?? []) as { coa_code: string; nama: string }[]) if (!names.has(a.coa_code)) names.set(a.coa_code, a.nama);
    for (const page of pages) {
      for (const l of (page.data ?? []) as { entry_id: string; coa_accounts: Rel<{ code: string }> }[]) {
        const code = one(l.coa_accounts)?.code;
        const nama = code ? names.get(code) : undefined;
        if (!nama) continue;
        const label = `${code} · ${nama}`;
        const prev = out.get(l.entry_id);
        out.set(l.entry_id, prev && !prev.includes(label) ? `${prev}; ${label}` : prev ?? label);
      }
    }
  } catch {
    return out;
  }
  return out;
}

/** journal_id → branch_id (cabang pembukuan pembayaran). Gagal baca = kosong. */
export async function loadJournalBranches(supabase: Client, journalIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (journalIds.length === 0) return out;
  try {
    const pages = await Promise.all(chunks(journalIds).map((ids) => supabase.from("journal_entries").select("id,branch_id").in("id", ids)));
    for (const page of pages) {
      if (page.error) return new Map();
      for (const j of (page.data ?? []) as { id: string; branch_id: string | null }[]) if (j.branch_id) out.set(j.id, j.branch_id);
    }
  } catch {
    return new Map();
  }
  return out;
}

export async function loadBranchNames(supabase: Client): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const { data, error } = await supabase.from("branches").select("id,name");
    if (error) return out;
    for (const b of (data ?? []) as { id: string; name: string }[]) out.set(b.id, b.name);
  } catch {
    return out;
  }
  return out;
}
