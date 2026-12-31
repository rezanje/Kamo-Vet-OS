// Pembacaan Pelanggan Teratas, dipakai bersama oleh halaman dan unduhan Excel.
import { completeReportQuery, completeReportQueryParalel } from "@/lib/report-query";
import { createClient } from "@/lib/supabase/server";
import { isCompletedSale } from "@/lib/sale-payment-reporting";
import { fakturGrosirOmzet, omzetDokumenGrosir, SELECT_FAKTUR_GROSIR, type FakturGrosirInti } from "@/lib/laporan-grosir";
import { bacaPelangganTeratasCepat } from "@/lib/laporan-sebulan";

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

export type Baris = {
  id: string; nama: string; hp: string; golongan: string;
  trx: number; total: number; terakhir: string | null;
};

export async function muatPelangganTeratas(dari: string, sampai: string): Promise<Baris[]> {
  const supabase = await createClient();
  // Jalur utama: dihitung di database (migrasi 20261231300000), aturan sama dengan pembaca lama di bawah. Pembaca lama hanya bila fungsinya belum ada.
  const cepat = await bacaPelangganTeratasCepat(supabase, dari, sampai);
  if (cepat) {
    return cepat.map((r) => ({ id: r.id, nama: r.nama, hp: r.hp ?? "", golongan: r.golongan ?? "—", trx: Number(r.trx) || 0, total: Number(r.total) || 0, terakhir: r.terakhir }));
  }
  // Belanja pelanggan datang dari TIGA pintu: penjualan petshop/online (sales),
  // tagihan klinik yang sudah lunas (invoices lewat visits), dan faktur penjualan
  // grosir. Menghitung sebagiannya saja bikin pelanggan pintu lain terlihat tidak
  // pernah belanja — pelanggan reseller paling sering jadi korbannya.
  // A1 (meeting 12 Nov 2026): semuanya berat, jadi baru ditarik setelah Tampilkan ditekan.
  const baca = async () => {
    return Promise.all([
      completeReportQueryParalel(() => supabase.from("sales")
        .select("id, customer_id, total, created_at, payment_plan, payments_finalized_at, voided_at", { count: "exact" })
        .gte("created_at", `${dari}T00:00:00+07:00`).lte("created_at", `${sampai}T23:59:59.999+07:00`)),
      completeReportQueryParalel(() => supabase.from("invoices")
        .select("id, total, created_at, visits!inner(customer_id)", { count: "exact" })
        .eq("paid_status", "Lunas").is("voided_at", null)
        .gte("created_at", `${dari}T00:00:00+07:00`).lte("created_at", `${sampai}T23:59:59.999+07:00`)),
      // Faktur grosir memakai tanggal faktur dan dihitung sejak terbit (akrual),
      // tidak menunggu pelunasan seperti tagihan klinik di atas.
      completeReportQuery(supabase.from("sales_invoices")
        .select(SELECT_FAKTUR_GROSIR, { count: "exact" })
        .gte("tanggal", dari).lte("tanggal", sampai)),
      completeReportQuery(supabase.from("customers")
        .select("id, name, phone, customer_categories(nama)", { count: "exact" })),
    ]);
  };
  const [{ data: sales }, { data: invoices }, { data: grosir }, { data: customers }] = await baca();

  const agg = new Map<string, { trx: number; total: number; terakhir: string | null }>();
  const catat = (custId: string | null, total: number, tanggal: string) => {
    if (!custId) return;
    const a = agg.get(custId) ?? { trx: 0, total: 0, terakhir: null };
    a.trx++;
    a.total += Number(total) || 0;
    if (!a.terakhir || tanggal > a.terakhir) a.terakhir = tanggal;
    agg.set(custId, a);
  };

  for (const s of (sales ?? []).filter(isCompletedSale) as { customer_id: string | null; total: number; created_at: string }[]) {
    catat(s.customer_id, s.total, s.created_at);
  }
  for (const iv of (invoices ?? []) as unknown as
    { total: number; created_at: string; visits: Rel<{ customer_id: string | null }> }[]) {
    catat(one(iv.visits)?.customer_id ?? null, iv.total, iv.created_at);
  }
  type FakturGrosirRow = FakturGrosirInti & { customer_id: string | null; tanggal: string; total: number };
  for (const f of fakturGrosirOmzet((grosir ?? []) as unknown as FakturGrosirRow[])) {
    catat(f.customer_id, omzetDokumenGrosir(f), f.tanggal);
  }

  type CustRow = { id: string; name: string; phone: string; customer_categories: Rel<{ nama: string }> };
  return ((customers ?? []) as unknown as CustRow[])
    .map((c) => {
      const a = agg.get(c.id);
      return {
        id: c.id, nama: c.name, hp: c.phone,
        golongan: one(c.customer_categories)?.nama ?? "—",
        trx: a?.trx ?? 0, total: a?.total ?? 0, terakhir: a?.terakhir ?? null,
      };
    })
    // Pelanggan tanpa transaksi di rentang ini tidak ditampilkan — laporannya
    // soal "siapa yang paling banyak belanja", bukan daftar pelanggan.
    .filter((r) => r.trx > 0)
    .sort((a, b) => b.total - a.total);
}
