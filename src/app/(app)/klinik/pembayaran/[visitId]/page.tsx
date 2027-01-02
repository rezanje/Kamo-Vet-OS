import { admitInpatient } from "../../rawat-inap/actions";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import { SubmitButton } from "@/components/SubmitButton";
import { TipeDanKandang } from "@/components/kandang/PilihKandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { loadBranchGroomingPolicy, loadServiceStaff, loggedInCashier } from "@/lib/service-performers-server";
import { dokterAwalKasir } from "@/lib/dokter-pemeriksa";
import { servicePerformerNames } from "@/lib/service-performers";
import { ActivityHistoryLink } from "@/components/ActivityHistoryLink";
import { TransactionHistoryPanel } from "@/components/TransactionHistoryPanel";
import { bolehLihatRiwayat, klinikHistory } from "@/lib/transaction-history";
import { loadActorNames } from "@/lib/transaction-history-server";
import { Popup } from "@/components/Popup";
import { readDemoPolicy } from "@/lib/clinic-demo-policy-server";
import { VoidReissueForm } from "./VoidReissueForm";
import { ClinicRefundPanel, loadClinicRefundData } from "./ClinicRefundPanel";
import { UangMukaRefundSection } from "./UangMukaRefundSection";
import { ClinicPaymentCorrectionPanel, type ClinicPaymentCorrectionRow } from "./ClinicPaymentCorrectionPanel";
import { clinicCorrectableParts } from "@/lib/clinic-payment-correction";
import { uangPindahanBersih } from "@/lib/uang-pindahan-bersih";
import { loadClinicPackages, loadClinicPaymentMaster } from "@/lib/clinic-payment";
import { customerPackageLines, type PackagePrintSource } from "@/lib/clinic-package-print";
import { randomUUID, createHash } from "node:crypto";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getOpenShift } from "@/lib/shift";
import { PaymentPageHeading, PaymentPatientHeader } from "./PaymentPresentation";
import { PembayaranForm } from "./PembayaranForm";
import { ChipGroomingLoyalti } from "@/components/ChipGroomingLoyalti";
import { bacaStatusLoyalti } from "@/lib/grooming-loyalti-server";
import { chipLoyalti } from "@/lib/grooming-loyalti";
import { InpatientPaymentPage } from "./InpatientPaymentPage";
import { LunasiRombonganForm } from "./LunasiRombonganForm";
import { PelunasanTagihanForm } from "./PelunasanTagihanForm";
import { KoreksiBayarKartu, type KeadaanKoreksiBayar } from "./koreksi-tindakan/KoreksiBayarKartu";
import { TanggalEfektifBanner } from "./batal-penerimaan/TanggalEfektifBanner";
import { sisaTagihan } from "@/lib/pelunasan-klinik";
import { getPajakSettings } from "@/lib/pajak";
import { getDpMinimalPercent, bolehMenerobosDp } from "@/lib/dp-minimal";
import { bolehSiklusTagihan } from "@/lib/uang-tagihan";
import { bacaBolehBatalPenerimaan, putuskanBolehBatalPenerimaan, tawarkanBatalPenerimaan } from "@/lib/batal-penerimaan-akses";
import { bacaBolehBatalTagihan, bolehTawarkanBatalTagihan, putuskanBolehBatalTagihan } from "@/lib/batal-tagihan-klinik";
import { bolehBayar, kategoriBerisiko } from "@/lib/tindakan";
import { bacaAturanConsent } from "@/lib/consent-server";
import { bacaRombongan } from "@/lib/rombongan-server";
import { punyaRombongan } from "@/lib/rombongan-cetak";
import { perkiraanTagihan, bekalPotonganKlinik, nilaiBaris } from "@/lib/tagihan-klinik";
import { UlasanBadge, type StatusUlasan } from "@/components/UlasanBadge";
import { berikutnyaBelumSelesai, labelStatus, ringkasTagihanRombongan } from "@/lib/rombongan-tagihan";
import { mulai } from "@/lib/u07-waktu";
import { readCompleteList } from "@/lib/checked-list";
import { manualDiscountAllowed } from "@/lib/manual-discount";
import { muatBagianUangMuka, labelMetodeInvoice } from "@/lib/metode-uang-muka";
import { isAdminRole } from "@/lib/peran-admin";

type SavedPrescriptionSource = Omit<PackagePrintSource, "deskripsi"> & {
  id: string; nama_obat: string; jenis: string | null; kategori: string | null;
  item_id: string | null; satuan: string | null; compound_recipe_id: string | null;
  salesperson_id?: string | null;
};
type SavedInvoiceSource = PackagePrintSource & {
  id: string; jenis: string; item_id: string | null; diskon_persen: number;
  compound_recipe_id: string | null; prescription_item_id: string | null; satuan: string | null;
  salesperson_id?: string | null;
};
type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}
const unverifiedBilling = () => new Error("Tagihan belum dapat diverifikasi. Muat ulang sebelum memproses pembayaran.");
/** Versi keranjang dari database; null hanya bila database belum punya fungsinya (sebelum migrasi). */
function versiKeranjang(baru: boolean, { data, error }: { data: unknown; error: { code?: string; message?: string } | null }): string | null {
  if (!baru) return null;
  if (error?.code === "PGRST202" && error.message?.includes("clinic_outpatient_cart_version")) return null;
  if (error || typeof data !== "string" || !/^v1:[0-9a-f]{32}$/.test(data)) throw unverifiedBilling();
  return data;
}
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

const STEPS = ["Pendaftaran", "Antrian", "Rekam Medis", "Pembayaran"];
const STEP_BY_STATUS: Record<string, number> = { Menunggu: 1, Diperiksa: 2, Pembayaran: 3, Selesai: 4 };

export default async function PembayaranPage({
  params,
  searchParams,
}: {
  params: Promise<{ visitId: string }>;
  searchParams: Promise<{ error?: string; success?: string; edit?: string; lunas?: string; dilewati?: string; rawatinap?: string;invoice?:string;receipt?:string;applications?:string;invoice_id?:string }>;
}) {
  const { visitId } = await params;
  const query = await searchParams;
  const { error, success, lunas: lunasParam, dilewati, rawatinap } = query;
  const invoiceRequestKey = randomUUID();
  const groupRequestKey = randomUUID();
  const supabase = await createClient();
  // Klinik-A: bacaan yang cuma butuh visitId dimulai bersamaan. Tiap hasil tetap
  // ditunggu & diperiksa di posisi lamanya (helper `mulai`), jadi urutan validasi,
  // notFound, dan pesan galat tidak berubah.
  const userP = mulai(supabase.auth.getUser());
  const bolehDiskonP = mulai(manualDiscountAllowed(supabase));
  const visitP = mulai(supabase
    .from("visits")
    .select("id, status, poli, dokter, created_at, archived_at, archive_reason, branch_id, customer_id, doctor_id, pemeriksa_id, service_provider_id, pets(name, species, weight, photo_url), customers(name, phone, address, review_catatan, customer_review_statuses(nama, warna, nada))")
    .eq("id", visitId)
    .maybeSingle());
  // Rekam medis opsional: transaksi walk-in tanpa dokter (grooming, beli obat,
  // retail) masuk lewat "Simpan & pembayaran" di registrasi — langsung ke invoice.
  const mrP = mulai(supabase
    .from("medical_records").select("id, catatan_resep").eq("visit_id", visitId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle());
  // jenis layanan: rawat inap kalau ada record inpatient, selain itu poli.
  const inpatP = mulai(supabase.from("inpatient_records").select("id,consent_id,discharged_at").eq("visit_id", visitId).order("created_at", { ascending: false }).limit(1).maybeSingle());
  const { data: { user: draftUser } } = await userP;

  const { data: visit } = await visitP;
  if (!visit) notFound();

  const { data: mr, error: mrError } = await mrP;

  if (mrError) throw unverifiedBilling();

  // G: racikan yang masih "Menunggu diracik" tidak menghalangi pembayaran, tapi kasir
  // harus mengkonfirmasi dulu supaya obatnya tidak ikut tertinggal saat pemilik pulang.
  const racikanPendingP = mr
    ? mulai(supabase.from("compounding_recipes").select("id").eq("medical_record_id", mr.id).eq("status", "pending").limit(1))
    : Promise.resolve({ data: [] as { id: string }[], error: null });
  const { data: inpat, error: inpatientError } = await inpatP;
  const linkedP = !inpatientError && inpat?.consent_id ? mulai(supabase.rpc("clinic_inpatient_consent_valid", {p_visit_id:visitId})) : null;
  // Klinik-A: bacaan khusus rawat jalan dimulai sekarang (pasien rawat inap pindah ke
  // layar kasir rawat inap di bawah dan tidak memakainya).
  const outpatient = !inpatientError && !(inpat && !query.invoice_id);
  const rombonganP = outpatient ? mulai(bacaRombongan(supabase, visitId)) : null;
  const invoiceRowsP = outpatient ? mulai(supabase
    .from("invoices").select("id, invoice_no, subtotal, discount, tax, total, dp_amount, dp_date, paid_status, metode_bayar, paid_at, reissued_from, correction_pending, created_at, request_key, salesperson_id, cashier_name, service_pricing_version")
    .eq("visit_id", visitId).is("voided_at", null)
    .order("created_at", { ascending: true }).order("id", { ascending: true })) : null;
  const allInvIdsP = outpatient ? mulai(supabase.from("invoices").select("id, invoice_no, reissued_from, created_at, voided_at").eq("visit_id", visitId)) : null;
  // Integrasi A+D: versi keranjang (paket D) berangkat bersama bacaan awal, dan baris resep
  // baru dibaca SETELAH versinya dijawab. Dengan begitu versi yang dikirim form sama dengan
  // baris yang tampil atau lebih lama (server menolak CART_STALE) — item dokter yang masuk
  // di antara dua bacaan tidak pernah tampil hilang sekaligus "segar". Halaman invoice
  // tersimpan mengabaikan hasil versi ini.
  const cartVersionP = outpatient ? mulai(supabase.rpc("clinic_outpatient_cart_version", {p_visit_id:visitId})) : null;
  // Satu bacaan resep untuk baris tagihan DAN kategori consent (dulu dibaca dua kali).
  const resepP = outpatient && mr ? mulai(cartVersionP!.then(() => readCompleteList<SavedPrescriptionSource>((from, to) => supabase.from("prescription_items")
    .select("id, nama_obat, qty, harga, jenis, kategori, item_id, satuan, compound_recipe_id, service_performers, salesperson_id, salesperson_name, package_item_id, package_qty, package:items!prescription_items_package_item_id_fkey(name)", { count: "exact" })
    .eq("medical_record_id", mr.id).is("record_withdrawn_at", null).order("created_at").order("id").range(from, to), "Rincian resep tagihan", { maxRows: null }))
    .catch(() => { throw unverifiedBilling(); })) : null;
  const consentRowsP = outpatient ? mulai(supabase.from("consents").select("status").eq("visit_id", visitId)) : null;
  const aturanConsentP = outpatient ? mulai(bacaAturanConsent(supabase)) : null;
  const pajakP = outpatient ? mulai(getPajakSettings(supabase)) : null;
  const dpP = outpatient ? mulai(Promise.all([
    getDpMinimalPercent(supabase),
    draftUser ? supabase.from("profiles").select("role").eq("id", draftUser.id).maybeSingle() : Promise.resolve({ data: null }),
  ])) : null;
  const unitCapabilityP = outpatient ? mulai(supabase.rpc("clinic_manual_invoice_units_supported")) : null;
  const groomingPolicyP = outpatient && visit.branch_id ? mulai(loadBranchGroomingPolicy(supabase, visit.branch_id)) : null;
  // Gerbang shift tetap diperiksa di posisi lamanya (hanya bila belum lunas); di sini cuma dibaca lebih awal.
  const shiftP = outpatient && draftUser ? mulai(getOpenShift(supabase as never, draftUser.id, "klinik")) : null;

  const { data: racikanPendingRows, error: racikanPendingError } = await racikanPendingP;
  if (racikanPendingError) throw unverifiedBilling();
  const racikanPending = (racikanPendingRows ?? []).length > 0;

  if (inpatientError) throw unverifiedBilling();
  if (linkedP) {
    const linked = await linkedP;
    if (linked.error || linked.data !== true) throw new Error("Persetujuan khusus rawat inap tidak valid. Periksa rekam medis sebelum membayar.");
  }
  const jenisLayanan = inpat ? "Rawat Inap" : visit.poli;
  const pet = one(visit.pets);
  const cust = one(visit.customers);
  const patient = {
    photo: pet?.photo_url ?? null,
    name: pet?.name ?? "—",
    species: pet?.species ?? "—",
    owner: cust?.name ?? "—",
    phone: cust?.phone ?? "—",
    address: cust?.address ?? "—",
    dokter: visit.dokter ?? "—",
    jenisLayanan,
    noInvoice: "(baru)",
    tanggal: new Date(visit.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
  };
  if (inpat && !query.invoice_id) return InpatientPaymentPage({db:supabase,visitId,recordId:inpat.id,branchId:visit.branch_id,userId:draftUser?.id??"",query,
    patient,catatanResep:mr?.catatan_resep??null,stayStatus:inpat.discharged_at?"Sudah pulang":"Masih dirawat",visitDoctorId:visit.doctor_id??null});

  // Status ulasan pemilik ditaruh di atas layar bayar: kalau dia pernah kasih
  // bintang 1, kasir klinik tahu sebelum bicara soal uang.
  const ulasanPemilik = one((cust as { customer_review_statuses?: Rel<StatusUlasan> } | null)?.customer_review_statuses ?? null);
  const activeStep = STEP_BY_STATUS[visit.status] ?? 3;

  // invoice AKTIF (belum di-void) — voided tetap tersimpan utk riwayat (Addendum §7).
  //
  // Rawat inap ditagih BERTAHAP sejak 29 Oktober 2026, jadi satu kunjungan bisa punya
  // beberapa invoice aktif. `maybeSingle()` dulu berubah jadi galat begitu tahap kedua
  // terbit, dan seluruh layar pembayaran mati. Layar ini menangani tagihan TERBARU;
  // pengelolaan tahapnya ada di layar Tagihan rawat inap berjalan.
  const { data: invoiceRows, error: invoiceError } = await invoiceRowsP!;
  if (invoiceError) throw unverifiedBilling();
  const invoiceAktif = invoiceRows ?? [];
  const invoice = query.invoice_id ? invoiceAktif.find(row=>row.id===query.invoice_id) ?? null : invoiceAktif.length ? invoiceAktif[invoiceAktif.length - 1] : null;
  if (query.invoice_id && !invoice) notFound();
  const tagihanBertahap = invoiceAktif.length > 1;
  // Klinik-A: katalog Barang & Jasa (±3.600 SKU + stok/satuan/harga) dan bekal promo
  // hanya dipakai keranjang yang bisa diubah (tagihan baru / koreksi) dan panel bayar
  // rombongan. Tagihan baru pasti memakainya, jadi langsung dimuat; tagihan tersimpan
  // menunggu hasil cek koreksi & rombongan di bawah. Tampilan tagihan terkunci —
  // termasuk layar sesudah "Bayar & Selesai" — tidak memuatnya.
  const startMaster = () => mulai(loadClinicPaymentMaster(supabase, visit.branch_id ?? null));
  let masterP = invoice ? null : startMaster();
  let serviceStaffP = invoice ? null : mulai(loadServiceStaff(supabase, visit.branch_id ?? null));
  // Klinik-A: bacaan yang hanya butuh invoice terpilih ikut berangkat bersama cek DEMO/koreksi.
  const invItemsP = invoice ? mulai(readCompleteList<SavedInvoiceSource>((from, to) => supabase.from("invoice_items")
    .select("id, deskripsi, qty, harga, jenis, item_id, diskon_persen, compound_recipe_id, prescription_item_id, satuan, service_performers, salesperson_id, salesperson_name, package_item_id, package_qty, package:items!invoice_items_package_item_id_fkey(name)", { count: "exact" })
    .eq("invoice_id", invoice.id).order("created_at").order("id").range(from, to), "Rincian tagihan tersimpan", { maxRows: null })
    .catch(() => { throw unverifiedBilling(); })) : null;
  // Koreksi tindakan setelah bayar: dibaca bersamaan dengan pembacaan tagihan lain (tidak menambah putaran berurutan); gagal baca = tidak tampil.
  // Pilihan kandang hanya dibutuhkan saat formulir masuk rawat inap bisa tampil.
  const papanKandangP = !inpat && visit.branch_id && (!invoice || invoice.paid_status === "DP") ? mulai(muatPapanKandang(supabase, visit.branch_id)) : null;
  const koreksiBayarP = invoice && !inpat ? mulai(Promise.resolve(supabase.rpc("clinic_invoice_receipt_state", { p_invoice_id: invoice.id })).catch(() => ({ data: null }))) : null;
  const paymentRowsP = invoice ? mulai(supabase.from("invoice_payments").select("id, amount, metode, transferred_from, reversal_of").eq("invoice_id", invoice.id)) : null;
  const refundDataP = invoice && invoice.paid_status === "Lunas" && !invoice.correction_pending ? mulai(loadClinicRefundData(supabase, invoice.id)) : null;
  // J02: peran pembaca + riwayat koreksi metode ikut berangkat bersama bacaan invoice
  // (bukan putaran tersendiri); riwayat hanya dipakai bila perannya OWNER/FINANCE.
  const viewerProfileP = invoice && draftUser
    ? mulai(supabase.from("profiles").select("role,is_active").eq("id", draftUser.id).maybeSingle())
    : null;
  const correctionRowsP = invoice && draftUser && !invoice.correction_pending && !invoice.reissued_from
    ? mulai(supabase.from("clinic_payment_corrections")
      .select("id, revision, amount, from_method, to_method, reason, created_at")
      .eq("invoice_id", invoice.id).order("revision", { ascending: false }))
    : null;
  const invoiceSalespersonP = invoice?.salesperson_id ? mulai(supabase.from("employees").select("nama").eq("id",invoice.salesperson_id).maybeSingle()) : null;
  const clinicPackagesP = invoice ? null : mulai(loadClinicPackages(supabase));
  const cashierP = !invoice && draftUser ? mulai(loggedInCashier(supabase, draftUser.id, visit.branch_id ?? null)) : null;
  const editLogP = mulai(allInvIdsP!.then(async ({ data: allInvIds }) => (allInvIds ?? []).length
    ? await supabase
        .from("invoice_edit_log")
        .select("id, field_changed, old_value, new_value, reason, edited_at, edited_by, invoice_id, profiles(full_name)")
        .in("invoice_id", (allInvIds ?? []).map((x) => x.id))
        .order("edited_at", { ascending: false })
    : { data: [] }));
  // Riwayat perubahan terpadu (hanya baca): log edit, terbit ulang, koreksi metode, refund dan batal kwitansi.
  // Berangkat bersama bacaan lain (tidak menambah putaran berurutan). Sumber tambahan dibaca hanya untuk
  // OWNER/ADMIN/FINANCE dan tiap tabel tetap lewat RLS-nya sendiri (koreksi metode: OWNER/FINANCE).
  const riwayatP = invoice && draftUser && viewerProfileP && allInvIdsP
    ? mulai(Promise.all([viewerProfileP, allInvIdsP, editLogP]).then(async ([{ data: profile }, { data: invRows }, { data: log }]) => {
      const viewer = profile as { role?: string; is_active?: boolean } | null;
      if (!(viewer?.is_active === true && bolehLihatRiwayat(viewer))) return null;
      const invoices = invRows ?? [];
      const [corrections, refunds, receipts] = await Promise.all([
        supabase.from("clinic_payment_corrections").select("id, invoice_id, revision, amount, from_method, to_method, reason, created_at, created_by")
          .in("invoice_id", invoices.map((x) => x.id)).order("created_at", { ascending: false }),
        supabase.from("clinic_refunds").select("id, no_refund, tanggal, total, method, keterangan, created_at, created_by").eq("visit_id", visitId).order("created_at", { ascending: false }),
        supabase.from("clinic_payment_receipts").select("id, no_kwitansi, total, status, void_reason, voided_at, voided_by").eq("visit_id", visitId).eq("status", "batal").order("voided_at", { ascending: false }),
      ]);
      const logRows = (log ?? []) as { id: string; invoice_id: string; field_changed: string; old_value: string | null; new_value: string | null; reason: string | null;
        edited_at: string; edited_by?: string | null; profiles?: Rel<{ full_name: string | null }> }[];
      const correctionRows = (corrections.data ?? []) as { id: string; revision: number; amount: number; from_method: string; to_method: string; reason: string; created_at: string; created_by: string | null }[];
      const refundRows = (refunds.data ?? []) as { id: string; no_refund: string; tanggal: string; total: number; method: string; keterangan: string | null; created_at: string; created_by: string | null }[];
      const receiptRows = (receipts.data ?? []) as { id: string; no_kwitansi: string; total: number; status: string; void_reason: string | null; voided_at: string | null; voided_by: string | null }[];
      const actors = await loadActorNames(supabase, [...logRows.map((l) => l.edited_by), ...correctionRows.map((c) => c.created_by),
        ...refundRows.map((r) => r.created_by), ...receiptRows.map((r) => r.voided_by)]);
      return {
        role: viewer?.role,
        error: !!(corrections.error || refunds.error || receipts.error),
        events: klinikHistory({
          viewerId: draftUser.id, names: actors.names,
          editLog: logRows.map((l) => ({ ...l, editor_name: one(l.profiles ?? null)?.full_name ?? null })),
          invoices: invoices.map((x) => ({ id: x.id, invoice_no: x.invoice_no, reissued_from: x.reissued_from ?? null, created_at: x.created_at ?? null, voided_at: x.voided_at ?? null })),
          corrections: correctionRows, refunds: refundRows, receipts: receiptRows,
        }),
      };
    }))
    : null;
  const [demoPolicy, demoStaffResult, demoSnapshotResult, koreksiBolehResult, batalDibaca, batalTagihanDibaca] = await Promise.all([
    !invoice ? readDemoPolicy(supabase) : Promise.resolve(null),
    !invoice ? supabase.rpc("clinic_demo_care_staff", {p_visit_id:visitId}) : Promise.resolve({data:[],error:null}),
    invoice ? supabase.from("clinic_demo_invoice_snapshots").select("fee_bearer,fee_amount,payments,incentive_pool").eq("invoice_id",invoice.id).maybeSingle() : Promise.resolve({data:null,error:null}),
    // Boleh-tidaknya tagihan ini dikoreksi DIPUTUSKAN DI BASIS DATA, bukan ditebak
    // di layar: aturannya sama persis dengan penjaga tulis (peran, uang di baris
    // pembayaran MAUPUN di kepala tagihan, riwayat yang sudah dibalik seluruhnya,
    // cabang, DEMO, tagihan batal). Tebakan lama di layar ini menolak keadaan yang
    // justru diterima RPC-nya, sehingga koreksi sesudah pembatalan kwitansi mentok.
    invoice ? supabase.rpc("clinic_invoice_correction_eligible", {p_invoice_id:invoice.id}) : Promise.resolve({data:false,error:null}),
    // Batalkan penerimaan: dibaca bersama bacaan lain (bukan rantai baru); peran dipakai belakangan hanya untuk jatuh-ke-Owner bila gagal baca.
    invoice ? bacaBolehBatalPenerimaan(supabase) : Promise.resolve(null),
    // B2 Batalkan tagihan (void murni): hanya dibaca untuk tagihan rawat jalan Belum Lunas/DP.
    bolehTawarkanBatalTagihan(invoice, !!inpat) ? bacaBolehBatalTagihan(supabase) : Promise.resolve(null),
  ]);
  const cartVersion = versiKeranjang(!invoice, cartVersionP ? await cartVersionP : {data:null,error:null});
  if (demoStaffResult.error || demoSnapshotResult.error) throw new Error("Rincian aturan DEMO gagal dibaca. Muat ulang sebelum membayar.");
  const demoSnapshot = demoSnapshotResult.data;
  const invItems: SavedInvoiceSource[] = invItemsP ? await invItemsP : [];
  const { data: paymentRows, error: paymentsError } = paymentRowsP
    ? await paymentRowsP
    : { error: null, data: [] as { id: string; amount: number; metode: string | null; transferred_from: string | null; reversal_of?: string | null }[] };
  if (paymentsError) throw unverifiedBilling();
  // Uang pindahan terbit ulang yang penerimaannya sudah dibatalkan (baris pembalik tanpa transferred_from) tidak ikut terhitung.
  const creditAmount = uangPindahanBersih(paymentRows ?? []);
  const paidAmount = Number(invoice?.dp_amount ?? 0) + (paymentRows ?? [])
    .reduce((sum, p) => sum + Number(p.amount), 0);
  // Gagal membaca kelayakan = form koreksi tidak ditawarkan (bukan layar mati):
  // kasir tetap bisa menerima pembayaran, dan tidak ada koreksi yang dijanjikan
  // lalu ditolak server. Nilai ini BUKAN otorisasi — RPC koreksinya memeriksa
  // ulang peran dan mengunci barisnya sendiri sebelum menyentuh uang.
  const canEdit = Boolean(invoice) && !demoSnapshot && koreksiBolehResult.data === true;
  if (canEdit) serviceStaffP ??= mulai(loadServiceStaff(supabase, visit.branch_id ?? null));

  // Satu pemilik bisa datang membawa beberapa hewan; tagihannya tetap terpisah per
  // kunjungan, tapi kasir perlu melihat semuanya sekaligus supaya tidak ada yang
  // tertinggal dan pemiliknya tidak dipanggil dua kali.
  const rombongan = await rombonganP!;
  const adaRombongan = punyaRombongan(rombongan?.baris);
  const ringkasan = rombongan ? ringkasTagihanRombongan(rombongan.baris) : null;
  const berikutnya = rombongan ? berikutnyaBelumSelesai(rombongan.baris, visitId) : null;
  const belumDitagih = (rombongan?.baris ?? []).filter((b) => b.invoiceNo === null);

  // Perkiraan tagihan hewan lain hanya tampil di panel rombongan (≥2 hewan).
  const perkiraanP = adaRombongan ? mulai(pajakP!.then((pajak) => perkiraanTagihan(supabase, belumDitagih.map((b) => b.visitId), pajak))) : null;
  if (canEdit || belumDitagih.length >= 2) masterP ??= startMaster();
  const bekalP = masterP ? mulai(masterP.then((m) => bekalPotonganKlinik(
    supabase, visit.branch_id ?? null, visit.customer_id ?? null, m.all.map((it) => it.id),
  ))) : null;

  // riwayat audit: log invoice aktif + log invoice lama (voided) utk visit ini.
  const { data: editLog } = await editLogP;

  // prefill item dari resep saat belum bayar: harga sudah diisi dokter di POS rekam medis
  // (kasir tetap boleh edit). Fallback jasa konsultasi kalau dokter tak input item apa pun.
  const resep: SavedPrescriptionSource[] = resepP ? await resepP : [];
  if (resep.some(row => row.package_item_id && (!one(row.package ?? null)?.name?.trim() || !Number.isInteger(Number(row.package_qty)) || Number(row.package_qty) <= 0))) throw unverifiedBilling();
  // item_id ikut dibawa (migrasi 0084): tanpa itu stok obat tidak bisa dipotong
  // saat pasien menebus, dan modalnya tidak pernah tercatat.
  const resepRows = (resep ?? []).map((r) => ({
    deskripsi: r.nama_obat, qty: r.qty, harga: Number(r.harga) || 0,
    jenis: r.jenis ?? "obat", item_id: r.item_id ?? null, satuan: r.satuan ?? null,
    prescription_item_id: r.id, recipe_id: r.compound_recipe_id ?? null,
    ...(r.package_item_id ? {package_item_id:r.package_item_id,package_qty:Number(r.package_qty)} : {}),
    ...(r.salesperson_id ? {salesperson_id:r.salesperson_id, salesperson_name:r.salesperson_name ?? null} : {}),
    ...(r.service_performers != null ? {service_performers:r.service_performers} : {}),
  }));

  // §6.3: tindakan berisiko wajib punya consent bertanda tangan sebelum boleh ditagih.
  // Klinik-A: baris resep yang sama (sudah dibaca di atas), bukan bacaan kedua.
  const kategoriRows = (resep ?? []).map((r) => ({ jenis: r.jenis, kategori: r.kategori }));
  const { data: consentRows } = await consentRowsP!;
  const jasaKategori = kategoriRows as { jenis: string; kategori: string | null }[];
  const consentList = (consentRows ?? []) as { status: string }[];
  // Aturan tindakan mana yang wajib berformulir diatur klinik sendiri di layar
  // Form Persetujuan, bukan dikunci di kode.
  const aturanConsent = await aturanConsentP!;
  const bolehTagih = bolehBayar(jasaKategori, !!inpat, consentList, aturanConsent);
  const katBerisiko = kategoriBerisiko(jasaKategori, !!inpat, aturanConsent);
  const prefill = resepRows.length
    ? resepRows
    : [{ deskripsi: `Jasa Konsultasi ${visit.poli}`, qty: 1, harga: 0, jenis: "jasa", item_id: null as string | null }];

  // Tarif PPN yang dipakai LAYAR harus sama dengan yang dipakai server saat
  // menyimpan. Mode PKP OFF → 0%, jadi kasir tidak menagih pajak yang tidak
  // pernah tercatat di invoice.
  const pajak = await pajakP!;
  const ppnRate = pajak.mode_pkp ? Number(pajak.ppn_rate) : 0;
  // Uang muka minimal berlaku untuk SEMUA tagihan klinik (Andri, 29 Oktober 2026).
  const [minDpPercent, { data: profilKasir }] = await dpP!;
  const bolehTerobosDp = bolehMenerobosDp((profilKasir as { role?: string } | null)?.role);
  // Batalkan + terbitkan ulang adalah pekerjaan keuangan (ditegakkan di database);
  // layar tidak menawarkannya ke peran lain supaya tidak menabrak penolakan.
  const bolehTerbitUlang = bolehSiklusTagihan((profilKasir as { role?: string } | null)?.role);
  // Batalkan penerimaan (Owner / peran berizin): hanya untuk tagihan yang punya uang diterima; database memeriksa ulang.
  const bolehBatalTerima = !!invoice && tawarkanBatalPenerimaan(invoice, paidAmount)
    && putuskanBolehBatalPenerimaan(batalDibaca, (profilKasir as { role?: string } | null)?.role);
  // B2 Batalkan tagihan (Owner / peran berizin): rawat jalan Belum Lunas/DP; database memeriksa ulang (uang tercatat, periode, poin, stok).
  const bolehBatalTagihan = bolehTawarkanBatalTagihan(invoice, !!inpat)
    && putuskanBolehBatalTagihan(batalTagihanDibaca, (profilKasir as { role?: string } | null)?.role);

  const lunas = invoice?.paid_status === "Lunas";
  // Pemberitahuan tanggal efektif (Owner memilih tanggal saat Batalkan penerimaan): diselesaikan di sini supaya halaman tetap satu render; gagal baca = tidak tampil.
  const koreksiBayar = ((await koreksiBayarP)?.data ?? null) as KeadaanKoreksiBayar | null;
  const bannerTanggalEfektif = invoice && !lunas ? await TanggalEfektifBanner({ visitId: visit.id, tagihan: [{ id: invoice.id, no: invoice.invoice_no ?? null }] }) : null;
  // Pelunasan DP/Belum Lunas rawat jalan oleh kasir klinik: invoice sama, laci shift sendiri.
  const sisaPelunasan = invoice ? sisaTagihan(Number(invoice.total), paidAmount) : 0;
  const pelunasanTerbuka = !inpat && !!invoice && !lunas && !invoice.correction_pending && sisaPelunasan > 0;
  const papanKandang = papanKandangP ? await papanKandangP : null;
  const refundData = refundDataP ? await refundDataP : null;

  // J02: Owner/Finance boleh mengoreksi Tunai <-> Transfer, juga sesudah shift ditutup.
  const [{ data: viewerProfile }, correctionRead] = await Promise.all([
    viewerProfileP ?? Promise.resolve({ data: null }),
    correctionRowsP ?? Promise.resolve({ data: [], error: null }),
  ]);
  const canCorrectMethod = !!invoice && !invoice.correction_pending && !invoice.reissued_from && viewerProfile?.is_active === true
    && (viewerProfile.role === "OWNER" || viewerProfile.role === "FINANCE");
  const { data: correctionData, error: correctionError } = canCorrectMethod
    ? correctionRead
    : { data: [], error: null };
  const riwayatResult = riwayatP ? await riwayatP : null;
  const tampilRiwayat = !!riwayatResult;
  const correctionParts = invoice ? clinicCorrectableParts(invoice, paymentRows ?? []) : [];
  // Label metode di kepala kartu: invoice yang dipotong uang muka dibaca dari kwitansi asalnya.
  const metodeLabel = invoice
    ? labelMetodeInvoice(invoice, paymentRows ?? [], await muatBagianUangMuka(supabase, [{ id: invoice.id, payments: paymentRows ?? [] }]))
    : "—";
  const correctionBlocked = refundData && (refundData.refunds.length > 0
    || refundData.requests.some((r) => r.status === "pending" || r.status === "diproses"))
    ? "Invoice sudah direfund atau sedang diproses refund; koreksi metode memerlukan rekonsiliasi finance." : null;

  // Kasir menyebut angka ke pemilik SEBELUM memilih metode bayar. Kunjungan yang
  // invoicenya belum dibuat tidak punya total tersimpan, jadi dihitung di sini
  // dengan rumus yang sama persis dengan aksi bayar rombongan.
  const perkiraan: Awaited<ReturnType<typeof perkiraanTagihan>> = perkiraanP ? await perkiraanP : new Map();
  const totalAkanDitagih = belumDitagih
    .filter((b) => perkiraan.get(b.visitId)?.bisaDibayar)
    .reduce((a, b) => a + (perkiraan.get(b.visitId)?.total ?? 0), 0);
  const tertahanConsent = belumDitagih.filter((b) => perkiraan.get(b.visitId)?.bisaDibayar === false);

  const savedDisplay = invoice ? customerPackageLines(invItems, { subtotal: invoice.subtotal }) : [];
  // Grooming Loyalti: status kartu pemilik (hanya sebelum ada tagihan). Mati / gagal baca = tidak ada chip, halaman persis seperti sebelumnya.
  const statusLoyalti = bolehTagih && !invoice && visit.customer_id ? await bacaStatusLoyalti(supabase, visit.customer_id) : null;
  const chipLoyaltiKlinik = statusLoyalti?.aktif ? chipLoyalti(statusLoyalti) : null;
  const savedPackages = [...new Map((invItems ?? []).filter(l => l.package_item_id).map(l => {
    const relation = Array.isArray(l.package) ? l.package[0] : l.package;
    return [l.package_item_id!, { id: l.package_item_id!, name: relation!.name!, componentIds: [] as string[] }] as const;
  })).values()];
  // Split obat vs jasa dari kolom `jenis` (2 tabel gaya referensi).
  const sourceItems = invoice
    ? (invItems ?? []).map((l) => ({
        deskripsi: l.deskripsi, qty: Number(l.qty), harga: Number(l.harga),
        jenis: l.jenis ?? "obat", item_id: l.item_id ?? null, satuan: l.satuan ?? null,
        prescription_item_id: l.prescription_item_id ?? null, recipe_id: l.compound_recipe_id ?? null,
        ...(l.id ? {source_invoice_item_id:l.id} : {}),
        salesperson_id:l.salesperson_id ?? null, salesperson_name:l.salesperson_name ?? null,
        diskon_persen: Number(l.diskon_persen) || 0,
        ...(l.package_item_id ? {package_item_id:l.package_item_id,package_qty:Number(l.package_qty)} : {}),
        ...(l.service_performers != null ? {service_performers:l.service_performers} : {}),
      }))
    : prefill;
  // Tarif rawat inap sekarang MANUAL (keputusan Andri, 29 Oktober 2026): staf memilih
  // jasa rawat inapnya dan mengetik sendiri jumlah hari yang mau ditagih pada tahap ini.
  // Kunci qty otomatis dari lama inap (keputusan Aldi, 19 Agustus) dicabut — sistem tidak
  // lagi menghitung hari sendiri. Dukungan `terkunci` di form sengaja dibiarkan supaya
  // draf lama yang tersimpan di peramban tetap terbuka tanpa error.
  const sourceVersion = cartVersion ?? createHash("sha256").update(JSON.stringify(sourceItems)).digest("hex");
  const initialObat = sourceItems.filter((r) => r.jenis !== "jasa");
  const initialJasa = sourceItems.filter((r) => r.jenis === "jasa");

  // Baris tambahan di kasir klinik wajib bisa dipilih dari master, bukan diketik
  // bebas: baris tanpa item_id tidak memotong stok dan HPP-nya nol, jadi obat
  // terjual tapi persediaan tidak pernah berkurang.
  const { obat: masterObatSemua, jasa: masterJasa } = masterP ? await masterP : { obat: [], jasa: [] };
  const clinicPackages = clinicPackagesP ? await clinicPackagesP : [];
  const recordedPackages = [...new Map(resep.filter(row => row.package_item_id).map(row => [row.package_item_id!, {
    id: row.package_item_id!, name: one(row.package ?? null)!.name!, componentIds: [] as string[],
  }] as const)).values()];
  const packagesForPayment = [...clinicPackages, ...recordedPackages.filter(row => !clinicPackages.some(option => option.id === row.id))];
  // Paket (Grup) hanya ditawarkan bila resepnya terbaca utuh — saat dipilih, paket dipecah
  // jadi isinya. Paket tanpa resep (atau koreksi tagihan) tidak bisa ditagih langsung.
  const paketSiap = new Set(clinicPackages.filter(option => option.resep).map(option => option.id));
  const masterObat = masterObatSemua.filter(item => !item.paket || paketSiap.has(item.id));
  const serviceStaff = serviceStaffP ? await serviceStaffP : [];
  const groomingPolicy = groomingPolicyP ? await groomingPolicyP : null;
  const groomingDoctorRequired = groomingPolicy?.doctorRequired ?? false;
  const cashier = invoice ? {name:invoice.cashier_name ?? "Kasir belum tercatat"} : cashierP ? await cashierP : {name:"Akun kasir"};
  // Older databases retain their base-unit-only invoice posting contract.
  const unitCapability = await unitCapabilityP!;
  const manualUnitsEnabled = !unitCapability.error && unitCapability.data === true;
  const { data: invoiceSalesperson } = invoiceSalespersonP
    ? await invoiceSalespersonP
    : { data: null };
  const sealedSalespersonName = invoiceSalesperson?.nama ?? "Tanpa penjual";

  // Bahan promo/voucher/diskon golongan untuk layar. Servernya tetap menghitung
  // ulang saat menyimpan — ini supaya kasir melihat angkanya lebih dulu.
  const bekal = bekalP ? await bekalP : null;
  // Semua tempat yang merender `bekal` (keranjang baru/koreksi, bayar rombongan) masuk `perluKatalog`.
  const bekalForm = () => { if (!bekal) throw unverifiedBilling(); return bekal; };

  const invoicePatient = { ...patient, noInvoice: invoice?.invoice_no ?? "(baru)",
    tanggal: new Date((invoice?.created_at as string) ?? visit.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
  };

  // Addendum §1: pembayaran klinik hanya bisa saat shift klinik terbuka (gate server-side).
  // Tanpa shift, tagihan tetap boleh DILIHAT semua peran yang memang bisa membuka layar ini (1 Januari 2027):
  // layar tampil "lihat saja", semua form penerima uang disembunyikan, dan aksi servernya tetap menolak tanpa shift.
  // Akun yang sama dengan bacaan sesi di atas (dulu dibaca ulang ke server Auth).
  const lihatSaja = !lunas && !(shiftP ? await shiftP : null);
  const bolehUbahTagihan = canEdit && !lihatSaja;
  // Draf tagihan (belum jadi invoice) untuk mode lihat saja: angka mentah dari resep +
  // PPN, sebelum promo/voucher/diskon kasir — potongan itu baru dihitung saat dibayar.
  const subtotalDraf = sourceItems.reduce((a, l) => a + nilaiBaris(l), 0);
  const ppnDraf = ppnRate > 0 && subtotalDraf > 0 ? Math.round((subtotalDraf * ppnRate) / 100) : 0;

  const bolehDiskon = await bolehDiskonP;
  return (
    <>
      <div style={{ marginBottom: 4 }}>
        <BackLink href="/klinik/antrian" className="back-btn"><i className="ti ti-arrow-left" /> Antrian</BackLink>
      </div>
      <PaymentPageHeading />

      <Popup message={error} />
      {lihatSaja && (
        <div className="p2ban" role="status" style={{ background: "#eff6ff", border: ".5px solid #bfdbfe", color: "var(--posb-dk)", justifyContent: "space-between" }}>
          <span>
            <i className="ti ti-eye" /> <b>Mode lihat saja</b> — kamu belum buka shift kasir di cabang ini. Tagihan bisa dicek,
            tapi untuk menerima pembayaran perlu mulai shift dulu.
          </span>
          <Link href={`/klinik/shift?next=${encodeURIComponent(`/klinik/pembayaran/${visit.id}${invoice ? `?invoice_id=${invoice.id}` : ""}`)}`} prefetch={false} className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
            <i className="ti ti-player-play" /> Mulai shift
          </Link>
        </div>
      )}
      <Popup tone="success" title="Pembayaran berhasil"
        message={!error && success === "bayar" && invoice?.paid_status === "Lunas" && visit.status === "Selesai" ? `Invoice ${invoice.invoice_no ?? ""} lunas. Cetak invoice untuk pelanggan.` : null}
        action={invoice ? { href: `/klinik/pembayaran/${visit.id}/invoice?invoice_id=${invoice.id}`, label: "Cetak Invoice", icon: "ti-printer" } : undefined} />
      {visit.archived_at && <div className="p2ban" role="alert"><i className="ti ti-archive" /> Kunjungan ini diarsipkan{visit.archive_reason ? ` (${visit.archive_reason})` : ""}. Tidak dapat diperiksa, dicatat atau dibayar sampai dipulihkan oleh pemilik/admin dari tab Diarsipkan di Antrian.</div>}
      {!invoice && <div className="p2ban" role="status">Draf tagihan kunjungan ini belum menjadi invoice tersimpan dan belum tercatat sebagai pembayaran atau penjualan.</div>}
      {tagihanBertahap && (
        <div className="p2ban" style={{ background: "#eff6ff", border: ".5px solid #bfdbfe", color: "var(--posb-dk)", justifyContent: "space-between" }}>
          <span>
            <i className="ti ti-stack-2" /> Kunjungan ini ditagih bertahap ({invoiceAktif.length} tagihan aktif).
            Panel di bawah — termasuk koreksi, terbit ulang, dan refund — bekerja pada tagihan
            <b> {invoice?.invoice_no ?? "terakhir"}</b> saja, bukan tahap yang lain.
            Seluruh tahap, riwayat pembayaran, dan sisa piutang ada di layar tagihan rawat inap.
          </span>

        </div>
      )}
      {!error && success === "bayar" && invoice && invoice.paid_status !== "Lunas" && <div className="p2ban" role="status">Invoice tersimpan. Status {invoice.paid_status}; pembayaran belum lunas. Lanjutkan pelunasan melalui tagihan yang sama.</div>}
      {invoice && <KoreksiBayarKartu visitId={visit.id} invoiceId={invoice.id} state={koreksiBayar} mode="banner" />}
      {invoice?.paid_status === "Lunas" && visit.status !== "Selesai" && <div className="p2ban" role="alert">Pembayaran sudah tercatat, tetapi status kunjungan belum selesai. Jangan menerima pembayaran ulang; periksa penyelesaian kunjungan.</div>}
      {!error && success === "edit" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Invoice diperbarui — perubahan tercatat di riwayat audit.
        </div>
      )}
      {!error && success === "rombongan" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {lunasParam ?? ""} tagihan diselesaikan sekaligus — cetak struk gabungan di panel bawah.
          {dilewati && <b style={{ marginLeft: 6, color: "#b45309" }}>Belum termasuk: {dilewati} — selesaikan satu per satu.</b>}
        </div>
      )}
      {!error && success === "koreksi-metode" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Metode pembayaran terkoreksi pada invoice ini. Jurnal koreksi dan alasannya tersimpan.
        </div>
      )}
      {!error && success === "reissue" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Invoice lama di-void, invoice baru diterbitkan (Belum Lunas).
        </div>
      )}

      {(ulasanPemilik || cust?.review_catatan?.trim()) && (() => {
        // Catatan internal boleh berdiri sendiri tanpa status ulasan (permintaan klinik 10 Nov).
        const warna = ulasanPemilik?.warna ?? "#c2410c";
        return (
          <div className="p2ban" style={{
            background: `color-mix(in srgb, ${warna} 8%, transparent)`,
            border: `.5px solid color-mix(in srgb, ${warna} 35%, transparent)`,
            color: warna,
          }}>
            {ulasanPemilik
              ? <UlasanBadge s={ulasanPemilik} />
              : <b><i className="ti ti-note" /> Catatan internal</b>}
            <span style={{ marginLeft: 8, color: "var(--tm)" }}>
              {cust?.review_catatan?.trim() || "Status ulasan pemilik — layani dengan perhatian lebih."}
            </span>
          </div>
        );
      })()}

      {/* Stepper */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 0 }}>
          {STEPS.map((s, i) => {
            const done = i < activeStep, active = i === activeStep;
            const color = done ? "#16a34a" : active ? "var(--acc)" : "var(--td)";
            return (
              <div key={s} style={{ display: "flex", alignItems: "center", flex: i < STEPS.length - 1 ? 1 : "0 0 auto" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{
                    width: 20, height: 20, borderRadius: "50%", flexShrink: 0,
                    background: done ? "#16a34a" : active ? "var(--acc)" : "#f3f4f6",
                    color: done || active ? "#fff" : "var(--td)",
                    display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 600,
                  }}>{done ? <i className="ti ti-check" /> : i + 1}</span>
                  <span style={{ fontSize: 11, fontWeight: active ? 600 : 400, color }}>{s}</span>
                </div>
                {i < STEPS.length - 1 && <div style={{ flex: 1, height: 1.5, background: done ? "#16a34a" : "var(--bd)", margin: "0 9px" }} />}
              </div>
            );
          })}
        </div>
      </div>

      {/* Pasien (hanya di tampilan read-only invoice lunas / mode lihat saja; form editable punya header sendiri) */}
      {invoice && (lunas || lihatSaja) && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 28px" }}>
            <Field label="Pasien" value={`${pet?.name ?? "—"} · ${pet?.species ?? ""}`} />
            <Field label="Pemilik" value={`${cust?.name ?? "—"} · ${cust?.phone ?? ""}`} />
            <Field label="Poli" value={visit.poli} />
            <Field label="Penjual historis" value={sealedSalespersonName} />
            <Field label="Kasir" value={invoice.cashier_name ?? "Kasir belum tercatat"} />
            {visit.dokter && <Field label="Dokter" value={visit.dokter} />}
          </div>
        </div>
      )}


      {/* Panel rombongan: muncul hanya kalau pemilik ini memang bawa lebih dari satu hewan. */}
      {adaRombongan && rombongan && ringkasan && (
        <div className="card" style={{ marginBottom: 12, borderColor: "#bfdbfe", background: "#f8fbff" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--posb-dk)" }}>
              <i className="ti ti-paw" /> {rombongan.customerName} membawa {ringkasan.jumlahPasien} pasien hari ini
            </div>
            <div style={{ fontSize: 11, color: "var(--tm)" }}>
              Total {rp(ringkasan.totalTagihan + totalAkanDitagih)} · sisa <b style={{ color: ringkasan.sisa + totalAkanDitagih > 0 ? "#b91c1c" : "#15803d" }}>{rp(ringkasan.sisa + totalAkanDitagih)}</b>
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 520 }}>
              <thead>
                <tr><th>Pasien</th><th>No. Tagihan</th><th style={{ textAlign: "right" }}>Total</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {rombongan.baris.map((b) => (
                  <tr key={b.visitId} style={{ background: b.visitId === visitId ? "#eff6ff" : undefined }}>
                    <td style={{ fontSize: 11.5, fontWeight: b.visitId === visitId ? 700 : 500 }}>
                      {b.hewan}{b.visitId === visitId ? " · sedang dibuka" : ""}
                    </td>
                    <td style={{ fontSize: 10.5, fontFamily: "monospace", color: "var(--tm)" }}>
                      {b.invoiceNo ?? "—"}
                      {(b.invoiceNos?.length ?? 0) > 1 && <div style={{ fontSize: 9 }}>+{(b.invoiceNos?.length ?? 1) - 1} tahap lain</div>}
                    </td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>
                      {b.invoiceNo === null && perkiraan.has(b.visitId) ? (
                        <>
                          {rp(perkiraan.get(b.visitId)!.total)}
                          <div style={{ fontSize: 9.5, color: "var(--td)" }}>perkiraan</div>
                        </>
                      ) : rp(b.total)}
                    </td>
                    <td><span className={`bge ${b.paidStatus === "Lunas" ? "g" : b.invoiceNo === null ? "" : "r"}`}>{labelStatus(b)}</span></td>
                    <td>
                      {b.visitId !== visitId && (
                        <Link href={`/klinik/pembayaran/${b.visitId}`} className="btn-def"
                          style={{ padding: "3px 9px", fontSize: 10.5, textDecoration: "none" }}>Buka</Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Sekali bayar untuk semua hewan: pemilik tidak dipanggil berkali-kali.
              Hanya untuk kunjungan yang tagihannya belum dibuat — yang sudah punya
              invoice (DP/sebagian bayar) punya jalur pelunasan sendiri. */}
          {belumDitagih.length >= 2 && !lihatSaja && (
            <LunasiRombonganForm key={`${visitId}:${rombongan.customerId ?? ""}:${rombongan.baris.map(b=>b.visitId).sort().join(",")}`}
              contextKey={createHash("sha256").update(`${rombongan.customerId ?? ""}:${rombongan.baris.map(b=>b.visitId).sort().join(",")}`).digest("hex")}
              visitId={visitId}
              requestKey={groupRequestKey}
              jumlahPasien={belumDitagih.length - tertahanConsent.length}
              total={totalAkanDitagih}
              tertahan={tertahanConsent.map((b) => b.hewan)}
              bekal={bekalForm()}
            />
          )}

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 9 }}>
            {berikutnya && (
              <Link href={`/klinik/pembayaran/${berikutnya.visitId}`} className="btn-acc"
                style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
                Lanjut ke {berikutnya.hewan} <i className="ti ti-arrow-right" />
              </Link>
            )}
            <Link href={`/klinik/pembayaran/${visitId}/struk-rombongan`} className="btn-def"
              style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
              <i className="ti ti-receipt" /> Struk gabungan
            </Link>
            <Link href={`/klinik/pembayaran/${visitId}/invoice-rombongan`} className="btn-def"
              style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
              <i className="ti ti-file-invoice" /> Invoice gabungan
            </Link>
            {ringkasan.adaBelumDitagih && (
              <span style={{ fontSize: 10, color: "#b45309", alignSelf: "center" }}>
                <i className="ti ti-alert-triangle" /> Ada pasien yang tagihannya belum dibuat.
              </span>
            )}
          </div>
        </div>
      )}

      {!bolehTagih && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", justifyContent: "space-between" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <i className="ti ti-file-alert" /> Pembayaran diblokir — tindakan {katBerisiko.join(", ")} wajib form persetujuan yang sudah ditandatangani.
          </span>
          <Link href={`/klinik/rekam-medis/${visit.id}`} className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
            Buat / Tanda Tangani
          </Link>
        </div>
      )}


      {!inpat && !lihatSaja && invoice?.paid_status === "DP" && !invoice.correction_pending && <div className="card">
        <h3>DP tercatat — lanjutkan Rawat Inap</h3>
        <p>Hanya untuk pasien yang diputuskan Rawat Inap. Tagihan dan DP lama tidak diubah atau diterima ulang. Dokter PIC dan persetujuan khusus tetap diperiksa.</p>
        <TransactionForm userId={draftUser?.id ?? ""} scope={`inpatient-admit:${visitId}`} action={admitInpatient}>
          <input type="hidden" name="visitId" value={visitId} />
          <input type="hidden" name="request_key" defaultValue={randomUUID()} data-draft-state />
          <TipeDanKandang kandang={papanKandang?.kandang ?? null} branchId={visit.branch_id ?? null} />
          <label>Rencana tindakan dari dokter PIC<input name="treatment_plan" className="fi" required maxLength={4000} /></label>
          <Link href={`/klinik/rekam-medis/${visitId}#persetujuan-rawat-inap`}>Periksa dokter / persetujuan</Link>
          <SubmitButton className="btn-acc" pendingText="Memproses…">Masukkan Rawat Inap (tanpa pembayaran ulang)</SubmitButton>
        </TransactionForm>
      </div>}
      {bannerTanggalEfektif}
      {bolehTagih && pelunasanTerbuka && invoice && !lihatSaja && (
        <PelunasanTagihanForm key={`${invoice.id}:${sisaPelunasan}`} visitId={visit.id} invoiceId={invoice.id}
          invoiceNo={invoice.invoice_no ?? ""} total={Number(invoice.total)} diterima={paidAmount} sisa={sisaPelunasan} requestKey={randomUUID()} />
      )}
      {chipLoyaltiKlinik ? <ChipGroomingLoyalti chip={chipLoyaltiKlinik} testId="chip-grooming-loyalti-klinik" /> : null}
      {!bolehTagih ? null : invoice && bolehUbahTagihan ? (
        <PembayaranForm
          bolehDiskon={bolehDiskon}
          serverError={error}
          key={`${draftUser?.id ?? ""}:${visit.id}:${invoice?.id ?? "new"}:${invoiceRequestKey}`}
          visitId={visit.id}
          requestKey={invoiceRequestKey}
          draftUserId={draftUser?.id ?? ""}
          sourceVersion={sourceVersion}
          draftScope={`payment:${visit.id}:${invoice?.id ?? "new"}`}
          patient={invoicePatient}
          ppnRate={ppnRate}
          initialObat={initialObat}
          initialJasa={initialJasa}
          manualUnitsEnabled={manualUnitsEnabled}
          masterObat={masterObat}
          masterJasa={masterJasa}
          bekal={bekalForm()}
          catatanResep={mr?.catatan_resep ?? null}
          initialDiscount={Number(invoice.discount)}
          initialDpAmount={Number(invoice.dp_amount)}
          initialCreditAmount={creditAmount}
          initialDpDate={invoice.dp_date}
          initialMetode={invoice.metode_bayar ?? ""}
          sealedSalespersonName={sealedSalespersonName}
          cashierName={cashier.name}
          serviceStaff={serviceStaff}
          visitDoctorId={visit.doctor_id ?? null}
          minDpPercent={minDpPercent}
          bolehTerobosDp={bolehTerobosDp}
          editMode
          performersInCorrection={bolehTerbitUlang}
          targetInvoiceId={invoice.id}
          packages={savedPackages}
        />
      ) : invoice ? (
        <>
          {demoSnapshot && <div className="p2ban">DEMO: admin {demoSnapshot.fee_bearer === "customer" ? "pelanggan" : "perusahaan"} {rp(Number(demoSnapshot.fee_amount))} · satu pool insentif {rp(Number(demoSnapshot.incentive_pool))}. Snapshot uang terkunci; terbit ulang mempertahankan nominal dan penerima.</div>}
          <div className="p2ban" style={{ background: lunas ? "#e8f5ee" : "#fffbeb", border: `.5px solid ${lunas ? "#86efac" : "#fcd34d"}`, color: lunas ? "#15803d" : "#92400e" }}>
            <i className={`ti ti-${lunas ? "circle-check" : "clock-dollar"}`} /> Status: {invoice.paid_status}
            {invoice.paid_status === "DP" && (!pelunasanTerbuka || lihatSaja) && ` — diterima ${rp(paidAmount)}, sisa ${rp(Number(invoice.total) - paidAmount)}`}
            {(editLog ?? []).length > 0 && (
              <span className="bge o" style={{ marginLeft: 8 }}><i className="ti ti-pencil" /> Diedit</span>
            )}
            {invoice.reissued_from && (
              <span className="bge b" style={{ marginLeft: 6 }}><i className="ti ti-rotate" /> Terbit ulang</span>
            )}
          </div>
          <div className="card">
            <div className="card-hd" style={{ justifyContent: "space-between" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <i className="ti ti-receipt" style={{ color: "var(--acc)" }} /> {invoice.invoice_no ?? "Rincian tagihan"}
                <span style={{ fontSize: 10, fontWeight: 400, color: "var(--tm)" }}>· {metodeLabel}</span>
              </span>
              <span style={{ display: "flex", gap: 5 }}>
                {bolehUbahTagihan && (
                  <Link href={`/klinik/pembayaran/${visit.id}?edit=1&invoice_id=${invoice.id}`} className="btn-def"
                    style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <i className="ti ti-pencil" /> Edit Invoice
                  </Link>
                )}
                {lunas && !inpat && (
                  <Link href={`/klinik/pembayaran/${visit.id}/struk`} className="btn-def"
                    style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <i className="ti ti-receipt-2" /> Struk
                  </Link>
                )}
                <Link href={`/klinik/pembayaran/${visit.id}/invoice?invoice_id=${invoice.id}`} className="btn-acc"
                  style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <i className="ti ti-file-invoice" /> Invoice
                </Link>
              </span>
            </div>
            <table className="tbl">
              <thead><tr><th>Item</th><th style={{ textAlign: "center" }}>Qty</th><th style={{ textAlign: "right" }}>Harga</th><th style={{ textAlign: "center" }}>Disk %</th><th style={{ textAlign: "right" }}>Subtotal</th></tr></thead>
              <tbody>
                {savedDisplay.map((l, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 500 }}>{l.deskripsi}{l.sources.some(s => s.salesperson_name) && <div style={{fontSize:10}}>Penjual (data lama): {[...new Set(l.sources.map(s => s.salesperson_name).filter(Boolean))].join(" · ")}</div>}<div style={{fontSize:10}}>{[...new Set(l.sources.flatMap(s => servicePerformerNames(s.service_performers)))].join(" · ")}</div></td>
                    <td style={{ textAlign: "center" }}>{l.qty}</td>
                    <td style={{ textAlign: "right" }}>{rp(l.harga)}</td>
                    <td style={{ textAlign: "center" }}>{l.diskon_persen === null ? rp(l.diskon) : Number(l.diskon_persen) > 0 ? `${Number(l.diskon_persen)}%` : "—"}</td>
                    <td style={{ textAlign: "right" }}>{rp(l.jumlah)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 10, marginLeft: "auto", width: 220 }}>
              <SumRow label="Subtotal" value={rp(invoice.subtotal)} />
              {invoice.discount > 0 && <SumRow label="Diskon" value={`- ${rp(invoice.discount)}`} />}
              <SumRow label="PPN 11%" value={rp(invoice.tax)} />
              <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--bd)" }}>
                <span style={{ fontWeight: 600 }}>Total</span>
                <span style={{ fontWeight: 700, color: "var(--acc)" }}>{rp(invoice.total)}</span>
              </div>
            </div>
          </div>

          {/* Tarik baris dari tagihan lunas (Owner, tagihan tahap rawat inap): halaman koreksi terpisah. */}
          {inpat && lunas && (profilKasir as { role?: string } | null)?.role === "OWNER" && (
            <div style={{ marginTop: 12 }}>
              <Link href={`/klinik/pembayaran/${visit.id}/koreksi?invoice_id=${invoice.id}`} className="btn-def"><i className="ti ti-arrow-back-up" /> Tarik baris (Owner)</Link>
            </div>
          )}

          {/* Ubah BMHP baris tindakan yang sudah ditagih (Owner, tagihan tahap rawat inap, lunas atau belum): halaman koreksi terpisah. */}
          {inpat && (profilKasir as { role?: string } | null)?.role === "OWNER" && (
            <div style={{ marginTop: 8 }}>
              <Link href={`/klinik/pembayaran/${visit.id}/koreksi-bmhp?invoice_id=${invoice.id}`} className="btn-def"><i className="ti ti-flask" /> Ubah BMHP tindakan (Owner)</Link>
            </div>
          )}

          {/* Batalkan penerimaan (gaya Accurate): uang keluar dari kas/bank, tagihan kembali Belum Lunas, lalu diubah dan diterima lagi. */}
          {bolehBatalTerima && invoice && (
            <div style={{ marginTop: 8 }}>
              <Link href={`/klinik/pembayaran/${visit.id}/batal-penerimaan?invoice_id=${invoice.id}`} className="btn-def"><i className="ti ti-receipt-off" /> Batalkan penerimaan</Link>
            </div>
          )}

          {/* Koreksi tindakan setelah bayar: ganti/buang baris tagihan yang sudah dibayar dalam satu transaksi (Owner / peran berizin). */}
          {invoice && <KoreksiBayarKartu visitId={visit.id} invoiceId={invoice.id} state={koreksiBayar} mode="tombol" />}

          {/* B2 Batalkan tagihan (void murni, tanpa pengganti): tagihan Belum Lunas/DP; Lunas harus Batalkan penerimaan dulu. */}
          {bolehBatalTagihan && invoice && (
            <div style={{ marginTop: 8 }}>
              <Link href={`/klinik/pembayaran/${visit.id}/batalkan-tagihan?invoice_id=${invoice.id}`} className="btn-def" style={{ color: "#b91c1c" }}><i className="ti ti-file-x" /> Batalkan tagihan</Link>
            </div>
          )}

          {/* J03: refund per baris untuk invoice lunas. */}
          {refundData && (
            <ClinicRefundPanel data={refundData} visitId={visit.id} userId={draftUser?.id}
              invoice={{ id: invoice.id, subtotal: Number(invoice.subtotal), total: Number(invoice.total) }}
              lines={(invItems ?? []).map((l) => ({ id: l.id, deskripsi: l.deskripsi, qty: Number(l.qty), harga: Number(l.harga), jenis: l.jenis, item_id: l.item_id,
                diskon_persen: l.diskon_persen === null ? null : Number(l.diskon_persen), compound_recipe_id: l.compound_recipe_id, satuan: l.satuan }))}
              message={success && !["bayar", "edit", "rombongan", "reissue", "koreksi-metode"].includes(success) ? success : undefined} />
          )}

          {/* Kembalikan saldo uang muka (Owner/Finance): sisa uang muka pasien dikembalikan lewat transfer; diselesaikan Finance di antrean refund. */}
          {inpat && lunas && <UangMukaRefundSection db={supabase} visitId={visit.id} role={(profilKasir as { role?: string } | null)?.role} requestKeyBase={invoiceRequestKey} />}

          {/* J02: koreksi Tunai <-> Transfer (Owner/Finance), jurnal koreksi; struk dan nominal tetap. */}
          {canCorrectMethod && draftUser && (correctionParts.length > 0 || (correctionData ?? []).length > 0) && (
            <ClinicPaymentCorrectionPanel userId={draftUser.id} visitId={visit.id} invoiceId={invoice.id}
              parts={correctionParts} history={(correctionData ?? []) as ClinicPaymentCorrectionRow[]}
              readError={!!correctionError} blocked={correctionBlocked} />
          )}

          {/* Void & Reissue — hanya invoice lunas (Addendum §7). */}
          {bolehTerbitUlang && (lunas || (paymentRows ?? []).length > 0) && !invoice.correction_pending && (correctionData ?? []).length === 0 && (
            <div className="card" style={{ marginTop: 12, borderColor: "#fca5a5" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#b91c1c", marginBottom: 6 }}>
                <i className="ti ti-file-x" /> VOID &amp; TERBITKAN ULANG
              </div>
              <div style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 8 }}>
                Pembayaran yang sudah diterima dialihkan ke invoice baru. Setelah koreksi, sisa tagihan dihitung ulang tanpa menerima uang dua kali. Pendapatan dari pembatalan, invoice baru, dan koreksinya tetap dibukukan di tanggal invoice asli.
              </div>
              <VoidReissueForm key={invoice.id} visitId={visit.id} invoiceId={invoice.id} requestKey={randomUUID()}/>
            </div>
          )}
        </>
      ) : lihatSaja ? (
        <>
          <PaymentPatientHeader patient={invoicePatient} />
          <div className="card">
            <div className="card-hd">
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <i className="ti ti-clipboard-list" style={{ color: "var(--acc)" }} /> Draf tagihan · baca saja
              </span>
            </div>
            <table className="tbl">
              <thead><tr><th>Item</th><th style={{ textAlign: "center" }}>Qty</th><th style={{ textAlign: "right" }}>Harga</th><th style={{ textAlign: "right" }}>Subtotal</th></tr></thead>
              <tbody>
                {sourceItems.map((l, i) => (
                  <tr key={i}>
                    <td style={{ fontWeight: 500 }}>{l.deskripsi}</td>
                    <td style={{ textAlign: "center" }}>{l.qty}</td>
                    <td style={{ textAlign: "right" }}>{rp(l.harga)}</td>
                    <td style={{ textAlign: "right" }}>{rp(nilaiBaris(l))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ marginTop: 10, marginLeft: "auto", width: 240 }}>
              <SumRow label="Subtotal" value={rp(subtotalDraf)} />
              {ppnDraf > 0 && <SumRow label={`PPN ${ppnRate}%`} value={rp(ppnDraf)} />}
              <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 6, borderTop: "1px solid var(--bd)" }}>
                <span style={{ fontWeight: 600 }}>Perkiraan total</span>
                <span style={{ fontWeight: 700, color: "var(--acc)" }}>{rp(subtotalDraf + ppnDraf)}</span>
              </div>
              <div style={{ fontSize: 10, color: "var(--td)", marginTop: 4 }}>
                Belum termasuk promo, voucher, dan diskon kasir — dihitung saat pembayaran diproses.
              </div>
            </div>
            {mr?.catatan_resep && (
              <div style={{ marginTop: 10, fontSize: 11, color: "var(--tm)" }}><b>Catatan resep:</b> {mr.catatan_resep}</div>
            )}
          </div>
        </>
      ) : (
        <PembayaranForm
          bolehDiskon={bolehDiskon}
          serverError={error}
          key={`${draftUser?.id ?? ""}:${visit.id}:new:${invoiceRequestKey}`}
          visitId={visit.id}
          requestKey={invoiceRequestKey}
          draftUserId={draftUser?.id ?? ""}
          sourceVersion={sourceVersion}
          draftScope={`payment:${visit.id}:new`}
          patient={invoicePatient}
          ppnRate={ppnRate}
          initialObat={initialObat}
          initialJasa={initialJasa}
          manualUnitsEnabled={manualUnitsEnabled}
          masterObat={masterObat}
          masterJasa={masterJasa}
          bekal={bekalForm()}
          packages={packagesForPayment}
          demoPolicy={demoPolicy}
          demoStaff={demoStaffResult.data ?? []}
          serviceStaff={serviceStaff}
          visitDoctorId={dokterAwalKasir({ poli: visit.poli, doctorId: visit.doctor_id, pemeriksaId: visit.pemeriksa_id, groomingDoctorRequired })}
          groomingDoctorRequired={groomingDoctorRequired}
          groomingApplies={groomingPolicy?.applies ?? false}
          cashierName={cashier.name}
          catatanResep={mr?.catatan_resep ?? null}
          allowDpAdmission={!inpat}
          initialDpAdmission={rawatinap === "1"}
          kandang={papanKandang?.kandang ?? null}
          kandangBranchId={visit.branch_id ?? null}
          racikanPending={racikanPending}
          minDpPercent={minDpPercent}
          bolehTerobosDp={bolehTerobosDp}
        />
      )}

      {invoice && <ActivityHistoryLink entity="invoices" id={invoice.id} />}
      {tampilRiwayat ? (
        <TransactionHistoryPanel title="RIWAYAT PERUBAHAN TRANSAKSI" events={riwayatResult!.events} error={riwayatResult!.error}
          hint={isAdminRole(riwayatResult!.role)
            ? "Edit invoice, terbit ulang, refund dan batal kwitansi untuk kunjungan ini. Koreksi metode bayar hanya terlihat oleh Owner dan Finance."
            : "Edit invoice, terbit ulang, koreksi metode bayar, refund dan batal kwitansi untuk kunjungan ini: siapa, kapan, apa, alasan."} />
      ) : (
      <>
      {(editLog ?? []).length > 0 && (
        <div className="crm-sec" style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--sb)", letterSpacing: ".04em", marginBottom: 8 }}>
            <i className="ti ti-history" /> RIWAYAT PERUBAHAN INVOICE
          </div>
          <table className="tbl" style={{ minWidth: 640 }}>
            <thead><tr><th>Waktu</th><th>Oleh</th><th>Field</th><th>Sebelum</th><th>Sesudah</th><th>Alasan</th></tr></thead>
            <tbody>
              {(editLog ?? []).map((l, i) => {
                const editor = one(l.profiles as Rel<{ full_name: string | null }>);
                return (
                  <tr key={i}>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{new Date(l.edited_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td style={{ fontSize: 10.5 }}>{editor?.full_name ?? "—"}</td>
                    <td><span className={`bge ${l.field_changed === "voided" ? "r" : "o"}`}>{l.field_changed}</span></td>
                    <td style={{ fontSize: 10.5, maxWidth: 180, wordBreak: "break-word" }}>{l.old_value ?? "—"}</td>
                    <td style={{ fontSize: 10.5, maxWidth: 180, wordBreak: "break-word" }}>{l.new_value ?? "—"}</td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{l.reason ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </>
      )}
    </>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return <div><div style={{ fontSize: 9.5, color: "var(--td)" }}>{label}</div><div style={{ fontSize: 12 }}>{value}</div></div>;
}
function SumRow({ label, value }: { label: string; value: string }) {
  return <div style={{ display: "flex", justifyContent: "space-between", padding: "3px 0", fontSize: 11.5 }}><span style={{ color: "var(--tm)" }}>{label}</span><span>{value}</span></div>;
}
