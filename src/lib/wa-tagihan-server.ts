// Blast pengingat tagihan — bagian yang membaca/menulis database dan mengirim WA. Aturan memilihnya ada di ./wa-tagihan.
import { kirimWA } from "./wa-provider";
import { jejakProvider } from "./wa-engine";
import { tanggalWIB } from "./tanggal";
import { cekBolehKirim } from "./wa-gerbang";
import { susunBlastTagihan, type AturanBlast, type KelompokBlast, type Lewati, type Rekening, type RiwayatTagihan, type Tagihan } from "./wa-tagihan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const HALAMAN = 1000;
const BATAS_BARIS = 20_000;
type Rel<T> = T | T[] | null;
const satu = <T,>(r: Rel<T> | undefined): T | null => (Array.isArray(r) ? r[0] ?? null : r ?? null);

async function bacaSemua<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, nama: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += HALAMAN) {
    const { data, error } = await query(from, from + HALAMAN - 1);
    if (error || !Array.isArray(data)) throw new Error(`Data ${nama} belum bisa dibaca. Tidak ada pengingat tagihan yang dikirim.`);
    rows.push(...data);
    if (data.length < HALAMAN) return rows;
    if (rows.length >= BATAS_BARIS) throw new Error(`Data ${nama} terlalu banyak untuk sekali baca. Tidak ada pengingat tagihan yang dikirim.`);
  }
}

async function jumlahPer(supabase: Db, table: string, kolom: string, nilai: string, ids: string[]): Promise<Map<string, number>> {
  const hasil = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 200) {
    const potong = ids.slice(i, i + 200);
    const rows = await bacaSemua<Record<string, unknown>>((from, to) => supabase.from(table).select(`${kolom}, ${nilai}`).in(kolom, potong).order("id").range(from, to), table);
    for (const r of rows) hasil.set(String(r[kolom]), (hasil.get(String(r[kolom])) ?? 0) + Number(r[nilai] ?? 0));
  }
  return hasil;
}

/** Tagihan belum lunas — rumus sama dengan Keuangan → Piutang. */
export async function bacaTagihanBelumLunas(supabase: Db): Promise<Tagihan[]> {
  type Inv = { id: string; invoice_no: string | null; total: number; dp_amount: number; created_at: string;
    visits: Rel<{ customer_id: string | null; branch_id: string | null; customers: Rel<{ id: string; name: string; phone: string | null }>; inpatient_records: Rel<{ id: string }> }> };
  type Fj = { id: string; no_faktur: string; tanggal: string | null; jatuh_tempo: string | null; total: number; carried_paid: number | null;
    returned_ar: number | null; customer_id: string | null; branch_id: string | null; customers: Rel<{ name: string; phone: string | null }> };
  const [invs, fjs, cabang] = await Promise.all([
    bacaSemua<Inv>((from, to) => supabase.from("invoices")
      .select("id, invoice_no, total, dp_amount, created_at, visits(customer_id, branch_id, customers(id, name, phone), inpatient_records(id))")
      .is("voided_at", null).neq("paid_status", "Lunas").order("id").range(from, to), "tagihan klinik"),
    bacaSemua<Fj>((from, to) => supabase.from("sales_invoices")
      .select("id, no_faktur, tanggal, jatuh_tempo, total, carried_paid, returned_ar, customer_id, branch_id, customers(name, phone)")
      .neq("status", "batal").order("id").range(from, to), "faktur penjualan"),
    bacaSemua<{ id: string; name: string }>((from, to) => supabase.from("branches").select("id, name").order("id").range(from, to), "cabang"),
  ]);
  const namaCabang = new Map(cabang.map(b => [b.id, b.name]));
  const [bayarInv, bayarFj] = await Promise.all([
    jumlahPer(supabase, "invoice_payments", "invoice_id", "amount", invs.map(i => i.id)),
    jumlahPer(supabase, "sales_receipts", "invoice_id", "jumlah", fjs.map(f => f.id)),
  ]);
  const hasil: Tagihan[] = [];
  for (const i of invs) {
    const visit = satu(i.visits);
    const cust = satu(visit?.customers);
    const sisa = Math.max(0, Number(i.total) - Number(i.dp_amount) - (bayarInv.get(i.id) ?? 0));
    if (sisa <= 0 || !visit?.customer_id) continue;
    hasil.push({ source: satu(visit.inpatient_records)?.id ? "ranap" : "klinik", refId: i.id, refNo: i.invoice_no ?? "(tanpa nomor)",
      tanggal: tanggalWIB(i.created_at), total: Number(i.total), sisa, customerId: visit.customer_id, customerName: cust?.name ?? "",
      phone: cust?.phone ?? null, branchId: visit.branch_id, branchName: visit.branch_id ? namaCabang.get(visit.branch_id) ?? null : null });
  }
  for (const f of fjs) {
    const cust = satu(f.customers);
    const sisa = Math.max(0, Number(f.total) - Number(f.carried_paid ?? 0) - Number(f.returned_ar ?? 0) - (bayarFj.get(f.id) ?? 0));
    if (sisa <= 0 || !f.customer_id) continue;
    hasil.push({ source: "reseller", refId: f.id, refNo: f.no_faktur, tanggal: f.jatuh_tempo ?? f.tanggal, total: Number(f.total), sisa,
      customerId: f.customer_id, customerName: cust?.name ?? "", phone: cust?.phone ?? null, branchId: f.branch_id,
      branchName: f.branch_id ? namaCabang.get(f.branch_id) ?? null : null });
  }
  return hasil;
}

export async function bacaAturanBlast(supabase: Db): Promise<AturanBlast> {
  const { data, error } = await supabase.from("wa_billing_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw new Error("Pengaturan blast tagihan belum bisa dibaca.");
  return {
    is_enabled: !!data?.is_enabled, template: data?.template ?? null, min_days_overdue: data?.min_days_overdue ?? null,
    repeat_every_days: data?.repeat_every_days ?? null, max_reminders: data?.max_reminders ?? null,
    send_weekdays: Array.isArray(data?.send_weekdays) ? data.send_weekdays.map(Number) : null,
    min_amount: data?.min_amount == null ? null : Number(data.min_amount),
    include_clinic: data?.include_clinic ?? true, include_inpatient: data?.include_inpatient ?? true, include_reseller: data?.include_reseller ?? true,
  };
}

export async function bacaRekeningCabang(supabase: Db): Promise<Rekening[]> {
  const { data, error } = await supabase.from("wa_billing_accounts").select("branch_id, bank, account_no, account_name, note");
  if (error) throw new Error("Rekening cabang belum bisa dibaca.");
  return (data ?? []) as Rekening[];
}

/** Pengingat yang benar-benar terkirim (dasar "ulang tiap N hari" & "maksimal N kali"); yang gagal boleh dicoba lagi. */
async function bacaRiwayatTerkirim(supabase: Db): Promise<RiwayatTagihan[]> {
  return bacaSemua<RiwayatTagihan>((from, to) => supabase.from("wa_billing_reminder_items")
    .select("source, ref_id, reminded_on, whatsapp_message_log!inner(status)").eq("whatsapp_message_log.status", "sent")
    .order("id").range(from, to), "riwayat pengingat tagihan");
}

export type HasilBlast = {
  enabled: boolean; dryRun: boolean; kurang: string[]; bukanHariKirim: boolean;
  kelompok: KelompokBlast[]; lewati: Lewati[]; created: number; sent: number; failed: number; duplikat: number; stop: number;
};

/**
 * Pratinjau (`dryRun`) atau kirim pengingat tagihan hari ini. Kirim hanya bila saklar AKTIF dan semua aturan terisi.
 * Anti dobel: satu pesan per pelanggan per cabang per hari (idempotency_key), dicatat SEBELUM dikirim.
 */
export async function jalankanBlastTagihan(supabase: Db, opts: { now?: Date; dryRun?: boolean } = {}): Promise<HasilBlast> {
  const now = opts.now ?? new Date();
  const dryRun = !!opts.dryRun;
  const hariIni = tanggalWIB(now.toISOString());
  const aturan = await bacaAturanBlast(supabase);
  const kosong = { created: 0, sent: 0, failed: 0, duplikat: 0, stop: 0 };
  if (!dryRun && !aturan.is_enabled) return { enabled: false, dryRun, kurang: [], bukanHariKirim: false, kelompok: [], lewati: [], ...kosong };
  const [tagihan, rekening, riwayat] = await Promise.all([bacaTagihanBelumLunas(supabase), bacaRekeningCabang(supabase), bacaRiwayatTerkirim(supabase)]);
  const susun = susunBlastTagihan({ tagihan, aturan, rekening, riwayat, hariIni });
  const hasil: HasilBlast = { enabled: aturan.is_enabled, dryRun, ...susun, ...kosong };
  if (dryRun || susun.kurang.length || susun.bukanHariKirim) return hasil;

  for (const k of susun.kelompok) {
    const gerbang = await cekBolehKirim(supabase, { customerId: k.customerId, phone: k.phone, jalur: "tagihan" });
    if (!gerbang.boleh) { hasil.stop++; continue; }
    const idempotencyKey = `billing:${k.customerId}:${k.branchId}:${hariIni}`;
    const { data: log, error: insertError } = await supabase.from("whatsapp_message_log").insert({
      customer_id: k.customerId, branch_id: k.branchId, trigger_key: "billing_reminder", idempotency_key: idempotencyKey,
      phone: k.phone, message: k.message,
    }).select("id").maybeSingle();
    if (insertError?.code === "23505") { hasil.duplikat++; continue; }
    if (insertError || !log) throw new Error("Pengingat tagihan belum bisa dicatat. Pengiriman dihentikan; periksa riwayat sebelum mencoba lagi.");
    const { error: itemError } = await supabase.from("wa_billing_reminder_items").insert(k.tagihan.map(t => ({
      log_id: log.id, customer_id: k.customerId, branch_id: k.branchId, source: t.source, ref_id: t.refId, ref_no: t.refNo, sisa: t.sisa, reminded_on: hariIni,
    })));
    if (itemError) {
      await supabase.from("whatsapp_message_log").update({ status: "failed", error: "Rincian tagihan belum tercatat; pesan tidak dikirim." }).eq("id", log.id);
      throw new Error("Rincian pengingat tagihan belum bisa dicatat. Pengiriman dihentikan; periksa riwayat sebelum mencoba lagi.");
    }
    hasil.created++;
    const kirim = await kirimWA(k.phone, k.message, { idempotencyKey, db: supabase, branchId: k.branchId });
    const { data: updated, error } = await supabase.from("whatsapp_message_log").update(kirim.ok
      ? { status: "sent", sent_at: new Date().toISOString(), ...jejakProvider(kirim) }
      : { status: "failed", error: kirim.reason ?? "Gagal kirim", ...jejakProvider(kirim) }).eq("id", log.id).select("id").maybeSingle();
    if (error || updated?.id !== log.id) throw new Error("Status pengingat tagihan belum tersimpan. Periksa riwayat; jangan kirim ulang otomatis.");
    if (kirim.ok) hasil.sent++; else hasil.failed++;
  }
  return hasil;
}
