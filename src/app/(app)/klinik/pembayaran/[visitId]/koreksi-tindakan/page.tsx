import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadClinicPackages, loadClinicPaymentMaster } from "@/lib/clinic-payment";
import { pesanKoreksi, type KonteksKoreksi } from "@/lib/koreksi-tindakan";
import { KoreksiTindakanForm } from "./KoreksiTindakanForm";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Koreksi tindakan setelah bayar (Owner / peran berizin "Batalkan penerimaan"): tagihan dan rekam medis berdampingan, pilih baris yang
 * diganti/dibuang, pilih pengganti dari katalog (termasuk paket), lihat akibat uang, simpan. Halaman terpisah: kasir tidak disentuh.
 */
export default async function KoreksiTindakanPage({ params, searchParams }: { params: Promise<{ visitId: string }>; searchParams: Promise<{ invoice_id?: string }> }) {
  const { visitId } = await params; const { invoice_id: invoiceId } = await searchParams;
  if (!uuid.test(visitId) || !invoiceId || !uuid.test(invoiceId)) notFound();
  const db = await createClient();
  const kembali = `/klinik/pembayaran/${visitId}?invoice_id=${invoiceId}`;
  const back = <div style={{ marginBottom: 8 }}><Link href={kembali} className="back-btn"><i className="ti ti-arrow-left" /> Kembali ke tagihan</Link></div>;
  const { data, error } = await db.rpc("clinic_paid_correction_context", { p_invoice_id: invoiceId });
  if (error || !data) return <>{back}<div className="p2ban" role="alert">{pesanKoreksi(error?.message)}</div></>;
  const ctx = data as KonteksKoreksi;
  const judul = <h1 style={{ fontSize: 16, margin: "4px 0 10px" }}>Koreksi tindakan setelah bayar {ctx.invoice_no}</h1>;
  if (ctx.refuse) return <>{back}{judul}<div className="p2ban" role="alert">{ctx.refuse.message}</div></>;
  const { data: kunjungan } = await db.from("visits").select("branch_id").eq("id", visitId).maybeSingle();
  const cabang = (kunjungan as { branch_id?: string | null } | null)?.branch_id ?? null;
  const [master, paket] = await Promise.all([loadClinicPaymentMaster(db, cabang), loadClinicPackages(db)]);
  const paketSiap = paket.filter((p) => p.resep);
  const katalog = [...master.obat.filter((i) => !i.paket), ...master.jasa].map((i) => ({ id: i.id, kode: i.code, nama: i.name, satuan: i.unit, harga: i.harga, jasa: !i.paket && master.jasa.some((j) => j.id === i.id), stok: i.stokGudang ?? null}));
  const paketKatalog = master.obat.filter((i) => i.paket && paketSiap.some((p) => p.id === i.id)).map((i) => ({ id: i.id, nama: i.name, harga: i.harga, resep: paketSiap.find((p) => p.id === i.id)!.resep! }));
  const hargaItem: Record<string, { satuan: string; harga: number; units: { unit: string; factor: number; harga: number }[] }> = {};
  for (const i of [...master.obat, ...master.jasa]) hargaItem[i.id] = { satuan: i.unit, harga: i.harga, units: (i.units ?? []).map((u) => ({ unit: u.unit, factor: Number(u.factor), harga: Number(u.sell_price) })) };
  return <>
    {back}
    {judul}
    <KoreksiTindakanForm key={invoiceId} visitId={visitId} invoiceId={invoiceId} konteks={ctx} katalog={katalog} paket={paketKatalog} hargaItem={hargaItem}
      requestKey={randomUUID()} kembaliHref={kembali} />
  </>;
}
