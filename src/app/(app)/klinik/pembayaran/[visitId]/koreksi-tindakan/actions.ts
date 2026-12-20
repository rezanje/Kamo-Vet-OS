"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { pesanKoreksi, PESAN_KOREKSI_BELUM_TERKONFIRMASI, type HapusRpc, type HasilKoreksi, type TambahanRpc } from "@/lib/koreksi-tindakan";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type HasilAksiKoreksi = { ok: true; hasil: HasilKoreksi } | { ok: false; pesan: string };

type Masukan = { invoiceId: string; hapus: HapusRpc[]; tambah: TambahanRpc[]; reason: string; key: string };

function bacaHapus(mentah: unknown): HapusRpc[] | null {
  if (!Array.isArray(mentah) || mentah.length > 50) return null;
  const out: HapusRpc[] = [];
  for (const r of mentah) {
    const a = r as { invoice_item_id?: unknown; prescription_item_id?: unknown };
    const inv = typeof a?.invoice_item_id === "string" && uuid.test(a.invoice_item_id) ? a.invoice_item_id : null;
    const rx = typeof a?.prescription_item_id === "string" && uuid.test(a.prescription_item_id) ? a.prescription_item_id : null;
    if ((inv === null) === (rx === null)) return null;
    out.push(inv ? { invoice_item_id: inv } : { prescription_item_id: rx! });
  }
  return out;
}

function bacaTambah(mentah: unknown): TambahanRpc[] | null {
  if (!Array.isArray(mentah) || mentah.length > 50) return null;
  const out: TambahanRpc[] = [];
  for (const r of mentah) {
    const a = r as Record<string, unknown>;
    if (typeof a?.item_id !== "string" || !uuid.test(a.item_id)) return null;
    const qty = Number(a.qty); const price = Number(a.price);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000 || !Number.isFinite(price) || price < 0 || Math.round(price * 100) !== price * 100) return null;
    const row: TambahanRpc = { item_id: a.item_id, qty, price };
    if (typeof a.unit === "string" && a.unit.trim()) row.unit = a.unit.trim().slice(0, 40);
    if (a.package_item_id !== undefined && a.package_item_id !== null) {
      const pq = Number(a.package_qty);
      if (typeof a.package_item_id !== "string" || !uuid.test(a.package_item_id) || !Number.isInteger(pq) || pq < 1) return null;
      row.package_item_id = a.package_item_id; row.package_qty = pq;
    }
    out.push(row);
  }
  return out;
}

function baca(form: FormData, perluAlasan: boolean): Masukan | string {
  const invoiceId = String(form.get("invoice_id") ?? "").trim();
  const reason = String(form.get("reason") ?? "").trim(); const key = String(form.get("request_key") ?? "").trim();
  if (!uuid.test(invoiceId)) return "Tagihan tidak valid. Muat ulang halaman.";
  let hapus: HapusRpc[] | null; let tambah: TambahanRpc[] | null;
  try { hapus = bacaHapus(JSON.parse(String(form.get("remove") ?? "[]"))); tambah = bacaTambah(JSON.parse(String(form.get("add") ?? "[]"))); }
  catch { return "Pilihan tidak terbaca. Muat ulang halaman."; }
  if (!hapus || !tambah) return "Pilihan baris atau item pengganti tidak valid. Muat ulang halaman.";
  if (hapus.length + tambah.length === 0) return "Pilih baris yang diganti/dibuang atau item pengganti.";
  if (perluAlasan) {
    if (reason.replace(/\s/g, "").length < 5 || reason.length > 500) return pesanKoreksi("REASON_REQUIRED: x");
    if (!key || key.length > 80) return "Identitas simpan belum siap. Muat ulang halaman.";
  }
  return { invoiceId, hapus, tambah, reason, key };
}

/** Pratinjau baca-saja: kode yang sama dijalankan di sub-transaksi yang dibatalkan. Tidak menulis apa pun. */
export async function pratinjauKoreksiTindakan(form: FormData): Promise<HasilAksiKoreksi> {
  const m = baca(form, false);
  if (typeof m === "string") return { ok: false, pesan: m };
  const db = await createClient();
  const { data, error } = await db.rpc("clinic_correct_paid_invoice_quote", { p_invoice_id: m.invoiceId, p_remove: m.hapus, p_add: m.tambah });
  if (error || !data) return { ok: false, pesan: pesanKoreksi(error?.message) };
  return { ok: true, hasil: data as HasilKoreksi };
}

/**
 * Simpan: SATU RPC atomik (batalkan penerimaan -> ganti baris pada tagihan yang sama -> catat ulang uang diterima), idempoten menurut kunci.
 * Respons hilang aman diulang dengan kunci yang sama. Otorisasi sebenarnya ada di database; layar hanya menyembunyikan tombolnya.
 */
export async function simpanKoreksiTindakan(form: FormData): Promise<HasilAksiKoreksi> {
  const m = baca(form, true);
  if (typeof m === "string") return { ok: false, pesan: m };
  const db = await createClient();
  const { data, error } = await db.rpc("clinic_correct_paid_invoice", { p_invoice_id: m.invoiceId, p_remove: m.hapus, p_add: m.tambah, p_reason: m.reason, p_request_key: m.key });
  if (error) return { ok: false, pesan: pesanKoreksi(error.message) };
  const h = data as HasilKoreksi | null;
  if (!h || h.status !== "OK" || h.invoice_id !== m.invoiceId) return { ok: false, pesan: PESAN_KOREKSI_BELUM_TERKONFIRMASI };
  revalidatePath("/", "layout");
  return { ok: true, hasil: h };
}
