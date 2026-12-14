// Persistent dashboard alerts backed by the same actionable queues used by each module.
// A failed read is shown as unknown; it must not look like an empty queue.
// Each alert is shown only when the role may open its queue under Akses Grup
// (same rule as the middleware), so the dashboard never links to a blocked page.
// If Akses Grup cannot be read, the role's default modules decide the links.
import { bolehBukaPath } from "@/lib/akses";
import { aturanEfektif, bacaTambahanAkses } from "@/lib/akses-akun";
import { CORRECTION_QUEUE_PATH } from "@/lib/purchase-correction-requests";
import { isAdminRole, peranPenyetujuEfektif } from "@/lib/peran-admin";
import { TRANSIT_TERTAHAN_PATH, batasWaktuTransit } from "@/lib/transit-tertahan";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;
export type PendingWork = { label: string; href: string; count: number | null; hasMore?: boolean };

/** Transfer refund queues behind /kas-bank/refund (petshop retur + clinic invoice refund). */
export const REFUND_QUEUES = [
  { rpc: "get_sales_refund_requests", source: "p_sale_id", optional: false },
  // The queue page treats a missing clinic RPC (before the J03 database step) as no clinic rows.
  { rpc: "get_clinic_refund_requests", source: "p_invoice", optional: true },
] as const;

/** PostgREST "function not found" — the database step that creates the RPC is not applied yet. */
export function isMissingFunction(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as { code?: unknown }).code === "PGRST202";
}

export async function loadPendingWork(db: AnyClient, role: string | null): Promise<PendingWork[]> {
  if (!role || !["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"].includes(role)) return [];
  let rules: { role: string; module_id: string }[] = [];
  const canOpen = (href: string) => bolehBukaPath(role, href.split("?")[0], rules);
  try {
  // E3 (meeting 12 Nov 2026): tautan pekerjaan tertunda mengikuti akses efektif akun (peran + sub-menu + akses khusus).
  const [{ data, error: rulesError }, tambahan] = await Promise.all([
    db.from("role_modules").select("role, module_id").eq("role", role), bacaTambahanAkses(db)]);
  if (rulesError || !Array.isArray(data)) throw new Error("Akses Grup belum dapat dibaca");
  rules = aturanEfektif(role, { rules: data, ...tambahan });
  const requests: Promise<PendingWork>[] = [];

  if (canOpen("/pengaturan/penyetuju")) {
  const approvalQuery = db.from("approval_requests").select("id", { count: "exact", head: true }).eq("status", "menunggu");
  if (role !== "OWNER") approvalQuery.eq("penyetuju_role", peranPenyetujuEfektif(role));
  requests.push(Promise.resolve(approvalQuery).then(
    (result: { count: number | null; error: unknown }) => ({
      label: "Pengajuan menunggu persetujuan", href: "/pengaturan/penyetuju",
      count: result.error || typeof result.count !== "number" ? null : result.count,
    }), () => ({ label: "Pengajuan menunggu persetujuan", href: "/pengaturan/penyetuju", count: null }),
  ));
  }

  if ((role === "OWNER" || isAdminRole(role)) && canOpen("/pembelian/perintah-bayar")) {
    requests.push(Promise.resolve(db.from("payment_orders").select("id", { count: "exact", head: true }).eq("status", "draft"))
      .then((result: { count: number | null; error: unknown }) => ({
        label: "Perintah bayar menunggu persetujuan", href: "/pembelian/perintah-bayar?pending=1",
        count: result.error || typeof result.count !== "number" ? null : result.count,
      }), () => ({ label: "Perintah bayar menunggu persetujuan", href: "/pembelian/perintah-bayar?pending=1", count: null })));
  }

  // A02/P01: only Super Admin processes purchase correction requests; requesters track
  // their own request on the source document instead of a dashboard alert.
  if (role === "OWNER" && canOpen(CORRECTION_QUEUE_PATH)) {
    requests.push(Promise.resolve(db.from("purchase_correction_requests").select("id", { count: "exact", head: true }).eq("status", "pending"))
      .then((result: { count: number | null; error: unknown }) => ({
        label: "Permintaan koreksi pembelian", href: CORRECTION_QUEUE_PATH,
        count: result.error || typeof result.count !== "number" ? null : result.count,
      }), () => ({ label: "Permintaan koreksi pembelian", href: CORRECTION_QUEUE_PATH, count: null })));
  }

  // Petshop and clinic (J03) transfer refunds share the /kas-bank/refund queue, so the alert
  // counts both. Each RPC applies the same finance role + branch scope as the queue page.
  if (canOpen("/kas-bank/refund")) requests.push(Promise.all(REFUND_QUEUES.flatMap(queue => ["pending", "diproses"].map(status =>
    Promise.resolve().then(() => db.rpc(queue.rpc, { [queue.source]: null, p_office: true, p_status: status, p_offset: 0 }))
      .then((result: { data: unknown; error: unknown }) => queue.optional && isMissingFunction(result.error) ? { data: [], error: null } : result)))
  ).then((results: { data: unknown; error: unknown }[]) => {
    const valid = results.every(result => !result.error && Array.isArray(result.data));
    const firstPageCount = valid ? results.reduce((count, result) => count + (result.data as unknown[]).length, 0) : null;
    return { label: "Refund transfer belum selesai", href: "/kas-bank/refund",
      count: firstPageCount, hasMore: valid && results.some(result => (result.data as unknown[]).length >= 100) };
  }, () => ({ label: "Refund transfer belum selesai", href: "/kas-bank/refund", count: null })));

  // Barang transit > 1 hari (permintaan Aldi 14 Des 2026): pemindahan + permintaan barang yang belum diterima.
  if (canOpen(TRANSIT_TERTAHAN_PATH)) {
    const batas = batasWaktuTransit();
    const label = "Barang transit lebih dari 1 hari belum diterima";
    requests.push(Promise.all([
      db.from("stock_transfers").select("id", { count: "exact", head: true })
        .eq("proses", "Kirim Barang").in("status", ["Sedang dikirim", "Diterima Sebagian"]).lt("created_at", batas),
      db.from("stock_requests").select("id", { count: "exact", head: true }).eq("status", "Dikirim").lt("shipped_at", batas),
    ]).then((results: { count: number | null; error: unknown }[]) => ({
      label, href: TRANSIT_TERTAHAN_PATH,
      count: results.every(r => !r.error && typeof r.count === "number") ? results.reduce((n, r) => n + (r.count as number), 0) : null,
    }), () => ({ label, href: TRANSIT_TERTAHAN_PATH, count: null })));
  }

  return (await Promise.all(requests)).filter(item => item.count === null || item.count > 0);
  } catch {
    return [
      { label: "Pengajuan menunggu persetujuan", href: "/pengaturan/penyetuju", count: null },
      ...(["OWNER", "ADMIN", "ADMIN_UMUM"].includes(role) ? [{ label: "Perintah bayar menunggu persetujuan", href: "/pembelian/perintah-bayar?pending=1", count: null }] : []),
      ...(role === "OWNER" ? [{ label: "Permintaan koreksi pembelian", href: CORRECTION_QUEUE_PATH, count: null }] : []),
      { label: "Refund transfer belum selesai", href: "/kas-bank/refund", count: null },
      { label: "Barang transit lebih dari 1 hari belum diterima", href: TRANSIT_TERTAHAN_PATH, count: null },
    ].filter(item => canOpen(item.href));
  }
}
