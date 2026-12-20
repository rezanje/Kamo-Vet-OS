import { cache } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

type StateKoreksi = { state?: string | null; cancelled_unpaid?: boolean; cancelled_amount?: number | null; can_correct?: boolean; refuse?: unknown } | null;

// Satu pembacaan per tagihan per permintaan (banner dan tombol memakai hasil yang sama). Gagal baca = tidak tampil apa pun.
const bacaState = cache(async (invoiceId: string): Promise<StateKoreksi> => {
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("clinic_invoice_receipt_state", { p_invoice_id: invoiceId });
    return error ? null : ((data ?? null) as StateKoreksi);
  } catch { return null; }
});

/**
 * Koreksi tindakan setelah bayar di halaman pembayaran. Komponen server tersendiri supaya pembacaan ini tidak menambah putaran
 * berurutan pada halaman (dirender React bersama bagian lain). Banner untuk SEMUA peran; tombol hanya bila database mengizinkan.
 */
export async function KoreksiBayarPanel({ visitId, invoiceId, mode }: { visitId: string; invoiceId: string; mode: "banner" | "tombol" }) {
  const st = await bacaState(invoiceId);
  if (!st) return null;
  const tawarkan = !!st.can_correct && !!st.state && !st.refuse;
  const href = `/klinik/pembayaran/${visitId}/koreksi-tindakan?invoice_id=${invoiceId}`;
  if (mode === "banner") {
    if (!st.cancelled_unpaid) return null;
    return <div className="p2ban" role="alert" data-testid="banner-penerimaan-dibatalkan"><i className="ti ti-alert-triangle" /> Penerimaan dibatalkan: jangan tagih ulang, pakai Koreksi tindakan.{" "}
      Pelanggan sudah membayar {Number(st.cancelled_amount ?? 0).toLocaleString("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 })}; uang itu dicatat ulang lewat Koreksi tindakan setelah bayar.{" "}
      {tawarkan ? <Link href={href} className="btn-def"><i className="ti ti-replace" /> Koreksi tindakan setelah bayar</Link> : "Minta Owner membuka Koreksi tindakan."}</div>;
  }
  if (!tawarkan || st.cancelled_unpaid) return null;
  return <div style={{ marginTop: 8 }}><Link href={href} className="btn-def"><i className="ti ti-replace" /> Koreksi tindakan setelah bayar</Link></div>;
}
