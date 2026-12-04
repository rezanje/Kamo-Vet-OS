import { HARI_MAKS_ANOMALI_BMHP, jumlahHari, susunAnomali, type BarisSumberBmhp, type FilterAnomali } from "@/lib/anomali-bmhp";
import { bacaAnakPerInduk } from "@/lib/laporan-baca-berkelompok";
import { bacaInvoiceKlinikCepat } from "@/lib/laporan-invoice-klinik";
import { batasTanggalWIB } from "@/lib/laporan-transaksi";
import { readReportRows } from "@/lib/hpp-reports-server";
import { BATAS_BACA_LAPORAN } from "@/lib/konkuren-batas";
import { periksaAksesStok } from "@/lib/stok-analisis-server";
import { tanggalWIB } from "@/lib/tanggal";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

// Di bawah awalan /laporan/jual-bawah-modal: memakai sub-menu Akses Grup yang sudah ada ("Penjualan di Bawah Modal", sama-sama OWNER/ADMIN/ADMIN_UMUM/FINANCE),
// jadi tanpa migrasi katalog sub-menu. Pola yang sama dengan Insentif Dokter di bawah /laporan/gaji.
export const HALAMAN_ANOMALI_BMHP = "/laporan/jual-bawah-modal/anomali-bmhp";
/** Sama dengan Penjualan di Bawah Modal: peran keuangan/pengelola + sub-menu diizinkan Akses Grup. */
export const PERAN_ANOMALI_BMHP = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"] as const;

/** Halaman dan unduhan: peran berizin DAN sub-menu diizinkan Akses Grup (gagal tertutup). */
export async function periksaAksesAnomaliBmhp(client: Client): Promise<boolean> {
  const akses = await periksaAksesStok(client, HALAMAN_ANOMALI_BMHP);
  return akses.ok && !!akses.role && (PERAN_ANOMALI_BMHP as readonly string[]).includes(akses.role);
}

type Rel<T> = T | T[] | null;
const satu = <T,>(v: Rel<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

type InvoiceInduk = {
  id: string; visit_id: string; invoice_no: string | null; created_at: string;
  visits: Rel<{ branch_id: string | null; branches: Rel<{ name: string }> }>;
};
type ItemDb = {
  id: string; invoice_id: string; deskripsi: string | null; qty: number | string; harga: number | string; hpp: number | string | null;
  bmhp_components: unknown; service_performers: unknown;
};

/** Invoice klinik tidak batal pada rentang (WIB inklusif). Jalur cepat = fungsi baca-saja yang sudah dipakai laporan lain; jalur lama bila fungsinya belum ada. */
async function bacaInvoice(client: Client, dari: string, sampai: string, cabangId: string): Promise<InvoiceInduk[]> {
  const cepat = await bacaInvoiceKlinikCepat(client, { dari, sampai, cabangId, denganItem: false });
  if (cepat) return cepat.invoices.filter((i) => i.voided_at === null) as unknown as InvoiceInduk[];
  const { mulai, akhir } = batasTanggalWIB(dari, sampai);
  return readReportRows<InvoiceInduk>(async (awal, ujung) => {
    const query = client.from("invoices")
      .select(`id, visit_id, invoice_no, created_at, visits${cabangId ? "!inner" : ""}(branch_id, branches(name))`, { count: "exact" })
      .is("voided_at", null).gte("created_at", mulai).lte("created_at", akhir);
    const { data, error, count } = await (cabangId ? query.eq("visits.branch_id", cabangId) : query).order("id").range(awal, ujung);
    return { data: data as unknown as InvoiceInduk[] | null, error, count };
  }, undefined, { paralel: BATAS_BACA_LAPORAN });
}

/**
 * Semua baris invoice klinik ber-BMHP (bmhp_components terisi, harga > 0) pada rentang dan cabang. Dibaca LENGKAP (hitungan pasti per kelompok);
 * kegagalan melempar galat, tidak pernah mengembalikan data terpotong. Baris item dibaca per 100 id invoice (pola laporan lain, hindari gabungan berat).
 */
export async function muatBarisBmhp(client: Client, dari: string, sampai: string, cabangId: string): Promise<BarisSumberBmhp[]> {
  if (jumlahHari(dari, sampai) > HARI_MAKS_ANOMALI_BMHP) throw new Error(`Rentang tanggal terlalu panjang (maksimal ${HARI_MAKS_ANOMALI_BMHP} hari). Persempit rentang.`);
  const invoices = await bacaInvoice(client, dari, sampai, cabangId);
  const perId = new Map(invoices.map((i) => [i.id, i] as const));
  const item = await bacaAnakPerInduk<ItemDb>(perId.keys(), async (batch, awal, ujung) => {
    const { data, error, count } = await client.from("invoice_items")
      .select("id, invoice_id, deskripsi, qty, harga, hpp, bmhp_components, service_performers", { count: "exact" })
      .in("invoice_id", batch).not("bmhp_components", "is", null).gt("harga", 0)
      .order("id").range(awal, ujung);
    return { data: data as unknown as ItemDb[] | null, error, count };
  });
  return item.map((x) => {
    const inv = perId.get(x.invoice_id);
    if (!inv) throw new Error("Invoice sumber baris laporan tidak dapat diverifikasi.");
    const kunjungan = satu(inv.visits);
    return {
      id: x.id, invoiceId: inv.id, visitId: inv.visit_id, invoiceNo: inv.invoice_no ?? "-", tanggal: tanggalWIB(inv.created_at),
      cabangId: kunjungan?.branch_id ?? null, cabang: satu(kunjungan?.branches ?? null)?.name ?? "-",
      item: (x.deskripsi ?? "").trim() || "(tanpa nama)", qty: Number(x.qty), harga: Number(x.harga), hpp: Number(x.hpp ?? 0),
      bmhpComponents: x.bmhp_components, servicePerformers: x.service_performers,
    };
  });
}

/** Baca + filter + penanda dalam satu panggilan; dipakai halaman dan unduhan Excel supaya angkanya sama. */
export async function muatAnomaliBmhp(client: Client, dari: string, sampai: string, cabangId: string, filter: FilterAnomali) {
  return susunAnomali(await muatBarisBmhp(client, dari, sampai, cabangId), filter);
}
