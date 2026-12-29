// Pembacaan Rincian Penjualan per Transaksi, dipakai bersama oleh halaman dan unduhan Excel supaya barisnya tidak pernah berbeda.
import { completeReportQuery, completeReportQueryParalel } from "@/lib/report-query";
import { createClient } from "@/lib/supabase/server";
import { batasTanggalWIB, type Kanal } from "@/lib/laporan-transaksi";
import { fakturGrosirOmzet, omzetDokumenGrosir, SELECT_FAKTUR_GROSIR, type FakturGrosirInti } from "@/lib/laporan-grosir";
import { isCompletedSale, saleMerchandiseTotal, salePaymentDescription, saleRefundMerchantFee, type SalePaymentSource } from "@/lib/sale-payment-reporting";
import { hrefInvoiceKlinik } from "@/lib/tautan-dokumen";
import { muatLabelMetodeInvoice } from "@/lib/metode-uang-muka";
import { akunTanpaNama, namaKasir } from "@/lib/kasir-rincian";
import { loadActorNames } from "@/lib/transaction-history-server";
import { bacaPenjualanRinciCepat } from "@/lib/laporan-sebulan";

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

export type Baris = {
  id: string;
  href: string;
  nomor: string;
  waktu: string;
  kanal: Kanal;
  cabang: string;
  cabangId: string | null;
  pelanggan: string;
  metode: string;
  total: number;
  merchandise: number;
  merchantFee: number;
  refundedFee: number;
  retur: number;
  status: string;
  /** Penginput transaksi; "-" bila dokumennya tidak mencatat. */
  kasir: string;
  /** Faktur grosir hanya punya tanggal, bukan jam — jamnya tidak boleh dikarang. */
  hanyaTanggal?: boolean;
};

export type SaringRinci = { dari: string; sampai: string; cabang: string; cabangId: string; kanal: string };

export async function muatPenjualanRinci({ dari, sampai, cabang, cabangId, kanal }: SaringRinci, siap = true) {
  const supabase = await createClient();
  // Rentang dipakai apa adanya sebagai batas hari WIB. created_at disimpan UTC,
  // jadi batasnya digeser 7 jam supaya struk jam 07:00 WIB tidak jatuh ke hari sebelumnya.
  const {mulai,akhir} = batasTanggalWIB(dari,sampai);

  // A1 (meeting 12 Nov 2026): sebelum Tampilkan ditekan hanya daftar cabang yang dibaca.
  // Setelahnya, cabang terpilih ikut disaring di query struk & invoice (id cabang hanya
  // bila terdaftar aktif — kolomnya uuid; nama dicocokkan persis seperti saringan di
  // memori, yang tetap dipakai sebagai pengaman). Faktur grosir sengaja tidak disaring
  // di query: faktur koreksi menandai faktur asalnya dari kumpulan yang sama.
  const { data: cabangList } = await completeReportQuery(supabase.from("branches").select("id, name", { count: "exact" }).eq("is_active", true).order("name"));
  const saringId = cabangId && cabangList.some((b) => b.id === cabangId) ? cabangId : "";
  const saringNama = cabangId ? "" : cabang;
  const qSales = () => supabase
    .from("sales")
    .select(`id, branch_id, no_struk, cashier_name, cashier_id, total, merchant_fee_total, metode_bayar, channel, marketplace_status, created_at, payment_plan, payments_finalized_at, voided_at, sale_payments(method, amount, fee_percent, fee_amount), branches${saringNama ? "!inner" : ""}(name), customers(name)`, { count: "exact" })
    .gte("created_at", mulai).lte("created_at", akhir);
  const qInvoices = () => supabase
    .from("invoices")
    .select(`id, invoice_no, cashier_name, cashier_profile_id, total, metode_bayar, dp_amount, stage_billing, paid_status, created_at, visit_id, visits${saringId || saringNama ? "!inner" : ""}(branch_id, branches${saringNama ? "!inner" : ""}(name), customers(name))`, { count: "exact" })
    .is("voided_at", null)
    .gte("created_at", mulai).lte("created_at", akhir);
  // Jalur utama: satu fungsi baca-saja di database per rentang 7 hari (migrasi 20261231300000). Nama cabang yang tepat satu dikirim sebagai id;
  // saringan nama di memori tetap berlaku. Pembaca berhalaman di bawah hanya bila fungsinya belum terpasang.
  const senama = saringNama ? cabangList.filter((b) => b.name === saringNama) : [];
  const cepat = siap ? await bacaPenjualanRinciCepat(supabase, { dari, sampai, cabangId: saringId || (senama.length === 1 ? String(senama[0].id) : "") }) : null;
  const bacaStruk = async () => cepat ? { data: cepat.sales as unknown[] } : completeReportQueryParalel<unknown>(() => (saringId ? qSales().eq("branch_id", saringId) : saringNama ? qSales().eq("branches.name", saringNama) : qSales())
    .order("created_at", { ascending: false }));
  const bacaInvoice = async () => cepat ? { data: cepat.invoices as unknown[] } : completeReportQueryParalel<unknown>(() => (saringId ? qInvoices().eq("visits.branch_id", saringId) : saringNama ? qInvoices().eq("visits.branches.name", saringNama) : qInvoices())
    .order("created_at", { ascending: false }));
  const tanpaData = Promise.resolve({ data: null, error: null });

  const [{ data: sales }, { data: invoices }, { data: grosir }, { data: returs }, { data: refundKlinik }, { data: returGrosir }] = siap ? await Promise.all([
    bacaStruk(),
    bacaInvoice(),
    // Faktur grosir disaring memakai kolom tanggal faktur (sudah tanggal WIB),
    // bukan created_at: faktur boleh ditanggali mundur dari saat pengetikannya.
    completeReportQuery(supabase
      .from("sales_invoices")
      .select(`${SELECT_FAKTUR_GROSIR}, created_by, branches(name), customers(name)`, { count: "exact" })
      .gte("tanggal", dari).lte("tanggal", sampai)),
    // Retur ditarik tanpa batas tanggal: struk bulan lalu bisa diretur bulan ini,
    // dan omzet struk itu harus terlihat sudah berkurang di daftar ini.
    completeReportQuery(supabase.from("sales_returns").select("id, sale_id, total", { count: "exact" }).is("voided_at", null)),
    // J03: refund klinik yang sudah diposting mengurangi invoice asalnya, sama seperti retur struk.
    completeReportQuery(supabase.from("clinic_refunds").select("id, invoice_id, total", { count: "exact" })),
    // Retur faktur grosir aktif, juga tanpa batas tanggal, dikurangkan dari faktur sumbernya.
    completeReportQuery(supabase.from("wholesale_returns").select("id, invoice_id, total", { count: "exact" }).eq("status", "posted")),
  ]) : await Promise.all([tanpaData, tanpaData, tanpaData, tanpaData, tanpaData, tanpaData]);

  const returPerStruk = new Map<string, number>();
  for (const r of (returs ?? []) as { sale_id: string; total: number }[]) {
    returPerStruk.set(r.sale_id, (returPerStruk.get(r.sale_id) ?? 0) + (Number(r.total) || 0));
  }

  const refundPerInvoice = new Map<string, number>();
  for (const r of (refundKlinik ?? []) as { invoice_id: string; total: number }[]) {
    refundPerInvoice.set(r.invoice_id, (refundPerInvoice.get(r.invoice_id) ?? 0) + (Number(r.total) || 0));
  }

  type SaleRow = SalePaymentSource & {
    id: string; branch_id: string | null; no_struk: string | null; total: number; metode_bayar: string | null;
    cashier_name?: string | null; cashier_id?: string | null;
    channel: string | null; marketplace_status: string | null; created_at: string;
    branches: Rel<{ name: string }>; customers: Rel<{ name: string }>;
  };
  type InvRow = {
    id: string; invoice_no: string | null; cashier_name?: string | null; cashier_profile_id?: string | null; total: number; metode_bayar: string | null; dp_amount?: number | null; stage_billing?: boolean | null;
    paid_status: string | null; created_at: string; visit_id: string;
    visits: Rel<{ branch_id: string | null; branches: Rel<{ name: string }>; customers: Rel<{ name: string }> }>;
  };

  type GrosirRow = FakturGrosirInti & {
    no_faktur: string | null; branch_id: string | null; tanggal: string; total: number; created_by?: string | null;
    branches: Rel<{ name: string }>; customers: Rel<{ name: string }>;
  };

  // Kasir: nama yang tersimpan di dokumen dipakai dulu; akun hanya dicari untuk dokumen tanpa nama
  // (order online, faktur grosir, data lama). Gagal baca nama tidak boleh menggagalkan laporan: tampil "-".
  const saleRows = (sales ?? []) as unknown as SaleRow[];
  const invRows = (invoices ?? []) as unknown as InvRow[];
  const grosirRows = (grosir ?? []) as unknown as GrosirRow[];
  const { names: namaAkun } = siap ? await loadActorNames(supabase, [
    ...akunTanpaNama(saleRows.map((s) => ({ nama: s.cashier_name, akunId: s.cashier_id }))),
    ...akunTanpaNama(invRows.map((i) => ({ nama: i.cashier_name, akunId: i.cashier_profile_id }))),
    ...akunTanpaNama(grosirRows.map((f) => ({ nama: null, akunId: f.created_by }))),
  ]) : { names: new Map<string, string>() };

  const barisSales: Baris[] = saleRows.filter(isCompletedSale).map((s) => ({
    id: s.id,
    href: `/penjualan/${s.id}`,
    nomor: s.no_struk ?? "—",
    waktu: s.created_at,
    kanal: s.channel ? "Online" : "POS",
    cabang: one(s.branches)?.name ?? "—",
    cabangId: s.branch_id ?? null,
    pelanggan: one(s.customers)?.name ?? "—",
    metode: s.channel ?? salePaymentDescription(s),
    total: Number(s.total) || 0,
    merchandise: saleMerchandiseTotal(s),
    merchantFee: Number(s.merchant_fee_total) || 0,
    refundedFee: saleRefundMerchantFee(s, returPerStruk.get(s.id) ?? 0),
    retur: returPerStruk.get(s.id) ?? 0,
    // Order marketplace baru jadi uang setelah dana cair; POS selalu lunas di kasir.
    status: s.channel ? (s.marketplace_status === "piutang" ? "Belum cair" : "Cair") : "Lunas",
    kasir: namaKasir(s.cashier_name, s.cashier_id, namaAkun),
  }));

  // Tagihan rawat inap bertahap berlabel kepala "Tunai" (bawaan tahap); cara bayar sebenarnya
  // dibaca dari baris pembayaran / kwitansi uang muka. Invoice biasa tidak berubah.
  const metodeBertahap = await muatLabelMetodeInvoice(supabase,
    invRows.filter((i) => i.stage_billing)
      .map((i) => ({ id: i.id, metode_bayar: i.metode_bayar, dp_amount: i.dp_amount ?? 0 })));
  const barisKlinik: Baris[] = invRows.map((i) => {
    const v = one(i.visits);
    return {
      id: i.id,
      href: hrefInvoiceKlinik(i.visit_id, i.id),
      nomor: i.invoice_no ?? "—",
      waktu: i.created_at,
      kanal: "Klinik" as const,
      cabang: one(v?.branches ?? null)?.name ?? "—",
      cabangId: v?.branch_id ?? null,
      pelanggan: one(v?.customers ?? null)?.name ?? "—",
      metode: metodeBertahap.get(i.id) ?? i.metode_bayar ?? "—",
      total: Number(i.total) || 0,
      merchandise: Number(i.total) || 0,
      merchantFee: 0,
      refundedFee: 0,
      retur: refundPerInvoice.get(i.id) ?? 0, // refund klinik (J03), berapa pun tanggal refundnya
      status: i.paid_status ?? "—",
      kasir: namaKasir(i.cashier_name, i.cashier_profile_id, namaAkun),
    };
  });

  // Koreksi nilai faktur (batal + pengganti) sudah disaring di sini; retur barang grosir
  // tampil di kolom Retur dan mengurangi omzet bersih, sama seperti retur struk kasir.
  const returPerFaktur = new Map<string, number>();
  for (const r of (returGrosir ?? []) as { invoice_id: string; total: number }[]) {
    returPerFaktur.set(r.invoice_id, (returPerFaktur.get(r.invoice_id) ?? 0) + (Number(r.total) || 0));
  }
  const barisGrosir: Baris[] = fakturGrosirOmzet(grosirRows).map((f) => ({
    id: f.id,
    href: `/penjualan/faktur/${f.id}`,
    nomor: f.no_faktur ?? "—",
    waktu: `${f.tanggal}T00:00:00+07:00`,
    hanyaTanggal: true,
    kanal: "Grosir" as const,
    cabang: one(f.branches)?.name ?? "—",
    cabangId: f.branch_id ?? null,
    pelanggan: one(f.customers)?.name ?? "—",
    metode: "Faktur / tempo",
    total: omzetDokumenGrosir(f),
    merchandise: omzetDokumenGrosir(f),
    merchantFee: 0,
    refundedFee: 0,
    retur: returPerFaktur.get(f.id) ?? 0,
    // Akrual: faktur yang masih berjalan tetap omzet, statusnya saja yang belum lunas.
    status: (f.status ?? "").trim().toLowerCase() === "lunas" ? "Lunas" : "Belum lunas",
    kasir: namaKasir(null, f.created_by, namaAkun),
  }));

  const rows = [...barisSales, ...barisKlinik, ...barisGrosir]
    .filter((r) => (cabangId ? r.cabangId === cabangId : cabang ? r.cabang === cabang : true))
    .filter((r) => (kanal ? r.kanal === kanal : true))
    // Dibandingkan sebagai waktu, bukan sebagai teks: struk memakai stempel UTC
    // sedangkan faktur grosir memakai awal hari WIB, jadi urutan hurufnya bisa keliru.
    .sort((a, b) => Date.parse(b.waktu) - Date.parse(a.waktu) || a.nomor.localeCompare(b.nomor));

  const totalOmzet = rows.reduce((a, r) => a + r.total, 0);
  const totalRetur = rows.reduce((a, r) => a + r.retur, 0);
  const totalFee = rows.reduce((a, r) => a + r.merchantFee, 0);
  const totalRefundedFee = rows.reduce((a, r) => a + r.refundedFee, 0);
  // Omzet yang dipakai per kanal = bersih setelah retur, supaya angka di kartu
  // ringkasan sama dengan uang yang benar-benar tinggal di perusahaan.
  const perKanal = (k: Kanal) =>
    rows.filter((r) => r.kanal === k).reduce((a, r) => a + r.total - r.retur, 0);

  return { rows, cabangList: cabangList as { id: string; name: string }[], totalOmzet, totalRetur, totalFee, totalRefundedFee, perKanal };
}
