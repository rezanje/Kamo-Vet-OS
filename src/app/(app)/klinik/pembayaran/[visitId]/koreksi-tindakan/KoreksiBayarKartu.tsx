import Link from "next/link";

export type KeadaanKoreksiBayar = { state?: string | null; cancelled_unpaid?: boolean; cancelled_amount?: number | null; can_correct?: boolean; refuse?: unknown };

/**
 * Banner + tombol "Koreksi tindakan setelah bayar" di halaman pembayaran. Komponen sinkron (keadaan dibaca halaman bersama pembacaan lain).
 * Banner untuk SEMUA peran bila penerimaan sudah dibatalkan; tombol hanya bila database mengizinkan. Keadaan kosong = tidak tampil apa pun.
 */
export function KoreksiBayarKartu({ visitId, invoiceId, state, mode }: { visitId: string; invoiceId: string; state: KeadaanKoreksiBayar | null; mode: "banner" | "tombol" }) {
  if (!state) return null;
  const tawarkan = !!state.can_correct && !!state.state && !state.refuse;
  // Penolakan dari database (mis. uang muka ikut batal, rekening/laci berbeda): banner tidak menjanjikan pencatatan ulang.
  const tolak = state.refuse && typeof state.refuse === "object" && typeof (state.refuse as { message?: unknown }).message === "string"
    ? (state.refuse as { message: string }).message : null;
  const href = `/klinik/pembayaran/${visitId}/koreksi-tindakan?invoice_id=${invoiceId}`;
  if (mode === "banner") {
    if (!state.cancelled_unpaid) return null;
    return <div className="p2ban" role="alert" data-testid="banner-penerimaan-dibatalkan"><i className="ti ti-alert-triangle" /> Penerimaan dibatalkan: jangan tagih ulang, pakai Koreksi tindakan.{" "}
      Pelanggan sudah membayar {Number(state.cancelled_amount ?? 0).toLocaleString("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 })};{" "}
      {tolak
        ? <>uang itu TIDAK bisa dicatat ulang otomatis: {tolak} </>
        : <>uang itu dicatat ulang lewat Koreksi tindakan setelah bayar.{" "}</>}
      {tawarkan ? <Link href={href} className="btn-def"><i className="ti ti-replace" /> Koreksi tindakan setelah bayar</Link> : tolak ? "Hubungi Finance." : "Minta Owner membuka Koreksi tindakan."}</div>;
  }
  if (!tawarkan || state.cancelled_unpaid) return null;
  return <div style={{ marginTop: 8 }}><Link href={href} className="btn-def"><i className="ti ti-replace" /> Koreksi tindakan setelah bayar</Link></div>;
}
