// Blast tagihan end-to-end dengan database palsu: baca tagihan (rumus Piutang), catat dulu, kirim, simpan status. Tanpa jaringan.
import { beforeEach, describe, expect, it, vi } from "vitest";

const kirim = vi.hoisted(() => vi.fn(async () => ({ ok: true, provider: "openwa", messageId: "m-1" })));
vi.mock("../wa-provider", () => ({ kirimWA: kirim }));
import { jalankanBlastTagihan, bacaTagihanBelumLunas } from "../wa-tagihan-server";

type Row = Record<string, unknown>;
function db(tables: Record<string, Row[]>) {
  const tulis: { table: string; op: string; value: unknown }[] = [];
  let seq = 0;
  const stop = new Set<string>(); let gerbangError = false;
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  return { tables, tulis, stop, rpcCalls, matiGerbang: () => { gerbangError = true; },
    // gerbang kirim (rpc wa_cek_kirim): bawaan boleh; nomor di `stop` ditahan; `matiGerbang` = pemeriksaan gagal
    async rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      if (name !== "wa_cek_kirim" || gerbangError) return { data: null, error: { message: "rpc gagal" } };
      return { data: stop.has(String(args.p_phone)) ? { boleh: false, kode: "STOP_NOMOR" } : { boleh: true, kode: "OK" }, error: null };
    },
    from(table: string) {
    const f: ((r: Row) => boolean)[] = []; let ins: Row[] | null = null; let upd: Row | null = null; let from = 0; let to = 999;
    const rows = () => (tables[table] ??= []);
    const run = () => {
      if (ins) {
        if (table === "whatsapp_message_log" && ins.some(r => rows().some(x => x.idempotency_key === r.idempotency_key))) return { data: null, error: { code: "23505", message: "dup" } };
        const added = ins.map(r => ({ id: `${table}-${++seq}`, status: table === "whatsapp_message_log" ? "queued" : undefined, ...r }));
        rows().push(...added); tulis.push({ table, op: "insert", value: added });
        return { data: added, error: null };
      }
      const hit = rows().filter(r => f.every(p => p(r)));
      if (upd) { hit.forEach(r => Object.assign(r, upd)); tulis.push({ table, op: "update", value: upd }); return { data: hit, error: null }; }
      return { data: hit.slice(from, to + 1), error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q, order: () => q,
      eq: (k: string, v: unknown) => { if (!k.includes(".")) f.push(r => r[k] === v); return q; },
      is: (k: string, v: unknown) => { f.push(r => (r[k] ?? null) === v); return q; },
      neq: (k: string, v: unknown) => { f.push(r => r[k] !== v); return q; },
      in: (k: string, v: unknown[]) => { f.push(r => v.includes(r[k])); return q; },
      range: (a: number, b: number) => { from = a; to = b; return q; },
      insert: (v: Row | Row[]) => { ins = Array.isArray(v) ? v : [v]; return q; },
      update: (v: Row) => { upd = v; return q; },
      maybeSingle: async () => { const r = run(); return { ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : null }; },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, ko),
    };
    return q;
  } };
}

const ATURAN = { id: true, is_enabled: true, template: "Halo {nama_pelanggan}\n{daftar_tagihan}\nTotal {total_sisa} ke {bank} {no_rekening} a.n. {atas_nama}",
  min_days_overdue: 3, repeat_every_days: 7, max_reminders: 3, send_weekdays: [1, 2, 3, 4, 5, 6, 7], min_amount: 0,
  include_clinic: true, include_inpatient: true, include_reseller: true };
const NOW = new Date("2026-11-30T03:00:00Z"); // Senin 10.00 WIB
function dasar(aturan: Row = ATURAN) {
  return db({
    wa_billing_settings: [aturan],
    wa_billing_accounts: [{ branch_id: "b1", bank: "BCA", account_no: "1234567890", account_name: "PT Kamo", note: null }],
    branches: [{ id: "b1", name: "Klinik A" }],
    invoices: [
      { id: "i1", invoice_no: "INV-1", total: 300000, dp_amount: 100000, paid_status: "DP", voided_at: null, created_at: "2026-11-20T02:00:00Z",
        visits: { customer_id: "c1", branch_id: "b1", customers: { id: "c1", name: "Budi", phone: "081234567890" }, inpatient_records: [] } },
      { id: "i2", invoice_no: "INV-2", total: 50000, dp_amount: 0, paid_status: "Belum Lunas", voided_at: null, created_at: "2026-11-21T02:00:00Z",
        visits: { customer_id: "c1", branch_id: "b1", customers: { id: "c1", name: "Budi", phone: "081234567890" }, inpatient_records: [] } },
      { id: "i3", invoice_no: "INV-3", total: 80000, dp_amount: 0, paid_status: "Lunas", voided_at: null, created_at: "2026-11-01T02:00:00Z", visits: null },
    ],
    invoice_payments: [{ id: "p1", invoice_id: "i1", amount: 50000 }, { id: "p2", invoice_id: "i2", amount: 50000 }],
    sales_invoices: [{ id: "f1", no_faktur: "FJ-1", tanggal: "2026-11-01", jatuh_tempo: "2026-11-15", total: 400000, carried_paid: 0, returned_ar: 100000,
      status: "terbit", customer_id: "c9", branch_id: "b1", customers: { name: "Reseller", phone: "0899999999" } }],
    sales_receipts: [{ id: "r1", invoice_id: "f1", jumlah: 100000 }],
    wa_billing_reminder_items: [], whatsapp_message_log: [],
  });
}
beforeEach(() => { kirim.mockReset(); kirim.mockResolvedValue({ ok: true, provider: "openwa", messageId: "m-1" }); });

describe("blast tagihan — server", () => {
  it("sisa tagihan memakai rumus Piutang (DP + pembayaran, retur & penerimaan faktur)", async () => {
    const t = await bacaTagihanBelumLunas(dasar());
    expect(t.map(x => [x.refNo, x.sisa]).sort()).toEqual([["FJ-1", 200000], ["INV-1", 150000]]);
  });
  it("saklar MATI: tidak membaca tagihan dan tidak mengirim", async () => {
    const d = dasar({ ...ATURAN, is_enabled: false });
    const h = await jalankanBlastTagihan(d, { now: NOW });
    expect(h.enabled).toBe(false); expect(kirim).not.toHaveBeenCalled(); expect(d.tulis).toEqual([]);
  });
  it("pratinjau menyusun pesan tanpa menulis/mengirim, walau saklar mati", async () => {
    const d = dasar({ ...ATURAN, is_enabled: false });
    const h = await jalankanBlastTagihan(d, { now: NOW, dryRun: true });
    expect(h.kelompok.map(k => k.customerName).sort()).toEqual(["Budi", "Reseller"]);
    expect(h.kelompok.find(k => k.customerName === "Budi")!.message).toContain("INV-1");
    expect(kirim).not.toHaveBeenCalled(); expect(d.tulis).toEqual([]);
  });
  it("kirim: catat log + rincian tagihan DULU, lalu kirim dengan kunci anti dobel, lalu simpan status & pengirim", async () => {
    const d = dasar();
    const h = await jalankanBlastTagihan(d, { now: NOW });
    expect(h).toMatchObject({ enabled: true, created: 2, sent: 2, failed: 0 });
    const log = d.tables.whatsapp_message_log;
    expect(log.every(l => l.trigger_key === "billing_reminder" && l.status === "sent" && l.provider === "openwa" && l.provider_message_id === "m-1")).toBe(true);
    expect(log.map(l => l.idempotency_key).sort()).toEqual(["billing:c1:b1:2026-11-30", "billing:c9:b1:2026-11-30"]);
    expect(d.tables.wa_billing_reminder_items.map(r => [r.ref_no, r.reminded_on])).toEqual(expect.arrayContaining([["INV-1", "2026-11-30"], ["FJ-1", "2026-11-30"]]));
    expect(kirim).toHaveBeenCalledWith("62812345678 90".replace(" ", ""), expect.stringContaining("Halo Budi"), expect.objectContaining({ idempotencyKey: "billing:c1:b1:2026-11-30", branchId: "b1" }));
    expect(d.tulis.findIndex(w => w.table === "wa_billing_reminder_items")).toBeLessThan(d.tulis.findIndex(w => w.op === "update"));
  });
  it("dijalankan dua kali di hari yang sama: tidak kirim dobel", async () => {
    const d = dasar();
    await jalankanBlastTagihan(d, { now: NOW });
    kirim.mockClear();
    const h = await jalankanBlastTagihan(d, { now: NOW });
    expect(kirim).not.toHaveBeenCalled();
    expect(h.created).toBe(0);
  });
  it("gagal kirim dicatat 'failed' dengan alasan, tidak dihitung sebagai pengingat terkirim", async () => {
    kirim.mockResolvedValue({ ok: false, reason: "OpenWA menolak (HTTP 409)", provider: "openwa" } as never);
    const d = dasar();
    const h = await jalankanBlastTagihan(d, { now: NOW });
    expect(h).toMatchObject({ sent: 0, failed: 2 });
    expect(d.tables.whatsapp_message_log.every(l => l.status === "failed" && String(l.error).includes("HTTP 409"))).toBe(true);
  });

  it("pelanggan STOP tidak dicatat dan tidak dikirim; pelanggan lain tetap", async () => {
    const d = dasar();
    d.stop.add("6281234567890"); // Budi (klinik) minta berhenti
    const h = await jalankanBlastTagihan(d, { now: NOW });
    expect(h.stop).toBe(1);
    expect(d.tables.whatsapp_message_log.every(l => l.phone !== "6281234567890")).toBe(true);
    expect(kirim).toHaveBeenCalledTimes(h.sent);
    expect(d.rpcCalls.every(c => c.args.p_jalur === "tagihan")).toBe(true);
  });

  it("pemeriksaan gerbang gagal = tidak ada yang dikirim (gagal tertutup)", async () => {
    const d = dasar(); d.matiGerbang();
    const h = await jalankanBlastTagihan(d, { now: NOW });
    expect(h).toMatchObject({ created: 0, sent: 0, failed: 0 });
    expect(h.stop).toBeGreaterThan(0);
    expect(kirim).not.toHaveBeenCalled();
    expect(d.tables.whatsapp_message_log).toEqual([]);
  });
});
