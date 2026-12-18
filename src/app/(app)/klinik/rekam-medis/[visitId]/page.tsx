import type { ClinicalCorrection } from "@/lib/clinical-correction";
import { servicePerformerNames } from "@/lib/service-performers";
import { loadBranchGroomingPolicy, loadServiceStaff } from "@/lib/service-performers-server";
import { loadBmhpDiblokir } from "@/lib/bahan-operasional-medis-bmhp";
import { loadClinicItemCategories, splitClinicItems } from "@/lib/clinic-item-categories";
import { loadClinicPackages } from "@/lib/clinic-payment";
import { stokPaket, type ResepPaket } from "@/lib/paket-klinik";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { createClient, createClientLintasCabang } from "@/lib/supabase/server";
import { unitOptions, type ItemUnit } from "@/lib/satuan";
import { hargaCabang, applyHargaCabang } from "@/lib/harga-cabang";
import { daftarDokter } from "@/lib/dokter";
import { performersForService } from '@/lib/clinical-staff';
import { RekamForm } from "./RekamForm";
import { GroomerHeaderField } from "./GroomerHeaderField";
import { PemeriksaHeaderField } from "./PemeriksaHeaderField";
import { bacaNamaPemeriksa } from "@/lib/dokter-pemeriksa";
import { muatPanelUbahDokter, PANEL_UBAH_DOKTER_TERSEMBUNYI } from "@/lib/ubah-dokter-pj-server";
import { UbahDokterPJ } from "@/components/UbahDokterPJ";
import { bacaHeaderGroomer } from "@/lib/groomer-kunjungan";
import { RacikanInline } from "./RacikanInline";
import { ConsentSection, type ConsentRow } from "@/app/(app)/klinik/consent/ConsentSection";
import { clinicAdmissionReadiness } from "@/lib/clinic-admission-readiness";
import { templatesForBranch } from "@/lib/consent";
import { admitInpatient, continueToInpatient } from "@/app/(app)/klinik/rawat-inap/actions";
import { readVisitContinuation, STAY_TYPE_LABEL, STAY_TYPES } from "@/lib/inpatient-stay";
import { SubmitButton } from "@/components/SubmitButton";
import { bacaSaudaraKunjungan } from "@/lib/rombongan-server";
import { ReferralPanel } from "./ReferralPanel";
import { FollowUpPanel, type FollowUpKunjungan } from "./FollowUpPanel";
import { bolehRacikKhusus, loadKatalogRacikan } from "@/lib/katalog-racikan-server";
import { loadClinicCompoundSkus, loadClinicSkuDetails } from "@/lib/clinic-compound-skus";
import { stokGudangKlinik } from "@/lib/stok-klinik";
import { readCompleteList } from "@/lib/checked-list";
import { Popup } from "@/components/Popup";
import { addendumAuthor, loadRecordAddenda, type AddendaLoad } from "@/lib/clinic-record-addenda";
import { tambahAdendumRekamMedis } from "./actions";
import { StokKurangDariPesan } from "@/components/StokKurangPopup";
import { labelSusulan, type SusulanFields } from "@/lib/rekam-medis-susulan";
import type { WithdrawnItem } from "@/lib/tarik-item";
import { adalahKekuranganStok } from "@/lib/stok-kurang";
import {
  adalahRiwayatBersama, bacaDetailRiwayatBersama, bacaRiwayatImporLintasCabang, dokterAktif, ownerAktif, type RiwayatImporLintasCabang,
} from "@/lib/riwayat-bersama";
import { isPlaceholderOwnerName } from "@/lib/impor-rekam-medis";
import { RekamMedisGagalDimuat, RiwayatBersamaDetail } from "./RiwayatBersamaDetail";
import { RekamLintasCabangDetail } from "./RekamLintasCabangDetail";
import { bacaRekamLintasCabang } from "@/lib/riwayat-pasien-server";
import { mulai } from "@/lib/u07-waktu";
import { muatRingkasanPelangganKlinik } from "@/lib/pelanggan-server";
import { RingkasanPelangganKlinik } from "@/components/RingkasanPelangganKlinik";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

// §3.4 visit state machine — 6 tahap sesuai desain dokter poli (referensi).
const STEPS: [string, string][] = [
  ["Pendaftaran", "ti-file-plus"],
  ["Antrian", "ti-users"],
  ["Rekam Medis", "ti-stethoscope"],
  ["Rawat Inap", "ti-bed"],
  ["Racik Obat", "ti-flask"],
  ["Pembayaran", "ti-credit-card"],
];

const fmtDaftar = (iso: string) => new Date(iso).toLocaleString("id-ID", {
  timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export default async function RekamMedisPage({
  params,
  searchParams,
}: {
  params: Promise<{ visitId: string }>;
  searchParams: Promise<{ error?: string; racikan?: string; success?: string; edit?: string; tab?: string }>;
}) {
  const { visitId } = await params;
  const { error, racikan, success, edit, tab } = await searchParams;
  const supabase = await createClient();
  // U07: semua bacaan yang cuma butuh visitId jalan bareng dalam satu putaran.
  // Dulu halaman ini antre ±12 perjalanan ke database satu per satu, dan halaman
  // ini ikut dirender ulang tiap kali rekam medis disimpan.
  // Klinik-A: tab saudara (2 bacaan berantai) dan izin racik khusus (3 bacaan berantai)
  // tidak menahan tahap 2; keduanya baru ditunggu saat dirender.
  const saudaraP = mulai(bacaSaudaraKunjungan(supabase, visitId));
  const bolehManualP = mulai(bolehRacikKhusus());
  const [
    { data: { user } },
    { data: visit, error: visitError },
    latestRecord,
    latestInvoice,
    [{ data: inpatient, error: inpatientError }, { data: referralRows }],
    [{ data: consentRows, error: consentsError }, { data: tplRows, error: templatesError }],
    { data: inpatientConsentRule, error: ruleError },
    followUpRead,
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("visits")
      .select("id, pet_id, branch_id, legacy_source_key, archived_at, archive_reason, poli, status, dokter, doctor_id, pemeriksa_id, keluhan, created_at, source, checked_in_at, service_started_at, service_finished_at, checked_out_at, service_provider_id, customer_id, pets(name, species, breed, weight, photo_url, created_at), customers(name, phone, address, tier)")
      .eq("id", visitId)
      .maybeSingle(),
    // Rekam medis & invoice terakhir: dipakai hanya bila kunjungan sudah tersimpan,
    // tapi membacanya selagi menunggu data kunjungan lebih murah daripada antre.
    supabase
      .from("medical_records")
      .select("*")
      .eq("visit_id", visitId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("invoices").select("id").eq("visit_id", visitId).limit(1).maybeSingle(),
    // Rawat inap aktif utk visit ini (Addendum §3 — admit dari rekam medis, design klinik/07).
    Promise.all([
      supabase.from("inpatient_records")
        .select("id, condition_status, discharged_at")
        .eq("visit_id", visitId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from("visit_referrals")
        .select("id, direction, facility, reason, notes, referred_at")
        .eq("visit_id", visitId).order("referred_at", { ascending: false }),
    ]),
    // Form persetujuan (spec 2026-07-20) — template yang berlaku utk cabang kunjungan ini.
    Promise.all([
      supabase.from("consents")
        .select("id, tindakan, isi_snapshot, kategori, template_id, status, signer_name, signature_data, signed_at")
        .eq("visit_id", visitId).order("created_at"),
      supabase.from("consent_templates").select("id, nama, kategori, branch_id, is_active"),
    ]),
    supabase.from("consent_rules").select("wajib,template_id").eq("kategori", "Rawat Inap").maybeSingle(),
    // Follow up kunjungan ini (kontrol / vaksin berikutnya) — tampil di kartu Follow up detail.
    supabase.from("follow_ups").select("id, jenis, tanggal, catatan, status")
      .eq("visit_id", visitId).order("tanggal"),
  ]);
  const draftUserId = user?.id ?? "";

  // RS-2: riwayat bersama hasil impor dibuka OWNER lewat pembaca baca-saja, dengan tampilan yang sama di cabang
  // aktif (SELECT biasa kosong) maupun "Semua cabang" (SELECT biasa melihatnya). Peran lain tidak berubah.
  // Gagal dimuat ≠ tidak ada: hanya jawaban kosong yang menjadi notFound.
  if (!visit || adalahRiwayatBersama(visit)) {
    let owner: boolean;
    try { owner = await ownerAktif(supabase, user?.id); }
    catch { return <RekamMedisGagalDimuat />; }
    if (owner) {
      const shared = await bacaDetailRiwayatBersama(supabase, visitId);
      if (shared.status === "gagal") return <RekamMedisGagalDimuat />;
      if (shared.status === "tidak-ada") {
        // Terlihat di SELECT biasa tapi ditolak pembaca (relasi tidak konsisten), atau bacaan biasa galat.
        if (visit || visitError) return <RekamMedisGagalDimuat />;
        notFound();
      }
      const { data: sharedPet, error: petError } = await supabase.from("pets")
        .select("id, customer_id, name, species, breed, customers(name, phone)").eq("id", shared.row.pet_id).maybeSingle();
      if (petError || !sharedPet || sharedPet.customer_id !== shared.row.customer_id) return <RekamMedisGagalDimuat />;
      const pemilik = one(sharedPet.customers as Rel<{ name: string; phone: string | null }>);
      const pemilikTidakSah = isPlaceholderOwnerName(pemilik?.name);
      return <RiwayatBersamaDetail row={shared.row} petName={sharedPet.name ?? "—"} species={sharedPet.species ?? null} breed={sharedPet.breed ?? null}
        ownerName={pemilikTidakSah ? "Pemilik perlu verifikasi" : pemilik?.name ?? "—"} phone={pemilikTidakSah ? "" : pemilik?.phone ?? ""} />;
    }
  }
  if (visitError) return <RekamMedisGagalDimuat />;
  const tampilImpor = (impor: RiwayatImporLintasCabang) => {
    if (impor.status !== "ada") return <RekamMedisGagalDimuat />;
    const pemilikTidakSah = isPlaceholderOwnerName(impor.owner?.name);
    return <RiwayatBersamaDetail row={impor.row} petName={impor.pet?.name ?? "—"} species={impor.pet?.species ?? null} breed={impor.pet?.breed ?? null}
      ownerName={pemilikTidakSah ? "Pemilik perlu verifikasi" : impor.owner?.name ?? "—"} phone={pemilikTidakSah ? "" : impor.owner?.phone ?? ""} />;
  };
  if (visit && adalahRiwayatBersama(visit)) {
    // DOKTER aktif kini membaca riwayat impor lewat RLS (baca saja, 20261109100100): tampil baca-saja, bukan halaman
    // kerja yang tombol simpannya pasti ditolak database. Peran lain yang sudah melihatnya tidak berubah.
    let dokter: boolean;
    try { dokter = await dokterAktif(supabase, user?.id); }
    catch { return <RekamMedisGagalDimuat />; }
    if (dokter) return tampilImpor(await bacaRiwayatImporLintasCabang(supabase, visitId));
  }
  if (!visit) {
    // Daftar rekam medis di cabang aktif kini ikut menampilkan riwayat impor (tanpa cabang). Bacaan berheader cabang
    // tidak melihatnya, jadi bagi pengguna yang memang berhak melihatnya di "Semua cabang" dibaca ulang tanpa header
    // (RLS pemanggil) dan ditampilkan baca-saja. Pengguna lain tetap tidak menemukannya (404 seperti sebelumnya).
    const { client: lintas, cabangAktif } = await createClientLintasCabang();
    if (cabangAktif) {
      const impor = await bacaRiwayatImporLintasCabang(lintas, visitId);
      if (impor.status !== "tidak-ada") return tampilImpor(impor);
    }
    // Rekam medis cabang lain (Andri 28 Nov 2026): peran klinik membacanya baca-saja lewat klien Rekam Medis
    // (migrasi 20261220000000). Peran lain / tidak ada = 404 seperti sebelumnya; galat baca = pesan gagal dimuat.
    const lain = await bacaRekamLintasCabang(visitId);
    if (lain.status === "gagal") return <RekamMedisGagalDimuat />;
    if (lain.status === "ada") return <RekamLintasCabangDetail data={lain} />;
    notFound();
  }

  const pet = one(visit.pets);
  const cust = one(visit.customers);
  // Ringkasan pelanggan ala kasir petshop (poin, tier, kategori, total/rata-rata transaksi, Grooming Loyalti): jalan bareng bacaan lain;
  // gagal baca = kotak tidak tampil. Pemilik tampungan/impor yang belum diverifikasi tidak diberi ringkasan.
  const ringkasanP = visit.customer_id && !isPlaceholderOwnerName(cust?.name)
    ? mulai(muatRingkasanPelangganKlinik(supabase, visit.customer_id as string)) : null;
  const menungguBayar = visit.status === "Pembayaran";
  const selesai = visit.status === "Selesai";
  const recorded = menungguBayar || selesai; // rekam medis sudah disimpan
  // Baris Groomer di header (baca saja): jalan bareng bacaan lain, gagal baca = baris tidak tampil.
  const groomerP = recorded ? mulai(bacaHeaderGroomer(supabase, visit)) : null;
  // Dokter pemeriksa dari antrian (visits.pemeriksa_id): baca saja; gagal baca = baris tidak tampil.
  const pemeriksaP = recorded && visit.pemeriksa_id ? mulai(bacaNamaPemeriksa(supabase, visit.pemeriksa_id as string)) : null;
  // Tombol "Ubah dokter" (koreksi dokter PJ salah input, rawat jalan dan rawat inap); gagal baca apa pun = tombol tersembunyi.
  const ubahDokterP = recorded && !visit.archived_at ? mulai(muatPanelUbahDokter(supabase, { branchId: visit.branch_id ?? null, dokterSekarang: visit.doctor_id ?? null })) : null;
  // Rekam medis tersimpan (read-only) setelah pemeriksaan selesai.
  let record: (Omit<ClinicalCorrection, "recordId" | "revision" | "prescriptions"> & { id: string; clinical_revision?: number }) | null = null;
  let mrId: string | null = null;
  let mrLoadFailed = false;
  let correctionDataFailed = false;
  let resep: (ClinicalCorrection["prescriptions"][number] & SusulanFields)[] = [];
  let withdrawn: WithdrawnItem[] = [];
  let racikanList: { id: string; recipe_name: string; dosage_form: string; total_volume: string; status: string }[] = [];
  if (recorded) {
    mrLoadFailed = !!latestRecord.error;
    record = latestRecord.data;
    mrId = latestRecord.data?.id ?? null;
  }

  // Tahap 2 — butuh status kunjungan/rekam medis. Cabang "tersimpan" dan "form
  // pemeriksaan" masing-masing dijalankan paralel.
  type MasterRow = {
    id: string; code: string | null; upc: string | null; name: string; unit: string; sell_price: number; is_compound_material: boolean;
    item_type: string; tindakan_kategori: string | null; category_id: string | null;
  };
  // K01: once billing is posted the original form stays locked; doctors append
  // a diagnosis/therapy addendum instead (no invoice, stock or payment change).
  const addendumScope = recorded && mrId && !mrLoadFailed;
  const examForm = !recorded || (edit === mrId && menungguBayar && !visit.checked_out_at && !latestInvoice.data && !latestInvoice.error);
  // Klinik-A: obat racik jadi hanya butuh kategori, jadi dibaca begitu kategori ada —
  // tidak menunggu seluruh katalog barang selesai dulu.
  const categoriesP = examForm ? mulai(loadClinicItemCategories(supabase)) : null;
  const compoundP = categoriesP ? mulai(categoriesP.then((categories) => loadClinicCompoundSkus(supabase, categories))) : null;
  // Seksi terpisah (izin Reza): daftar barang yang tidak boleh jadi BMHP baru; kosong selama fitur Bahan Operasional Medis mati.
  const diblokirP = examForm ? mulai(loadBmhpDiblokir(supabase)) : null;
  // Klinik-A: adendum, cek invoice aktif, dan kunjungan lanjutan hanya butuh id yang
  // sudah ada sesudah tahap 1, jadi ikut tahap 2 (dulu tiga putaran tersendiri).
  const [recordedData, examData, addenda, activeInvoiceCheck, continuation] = await Promise.all([
    recorded && mrId ? Promise.all([
      supabase
        .from("prescription_items")
        .select("id, item_id, nama_obat, qty, harga, satuan, faktor, aturan_pakai, jenis, kategori, service_performers, compound_recipe_id, bmhp_components, susulan_at, susulan_by_name, susulan_source, package_item_id, package_qty, package:items!prescription_items_package_item_id_fkey(name)")
        .eq("medical_record_id", mrId)
        // Baris yang ditarik (Tarik item) tidak lagi bagian resep/keranjang; tampil terpisah di bawah.
        .is("record_withdrawn_at", null)
        .order("created_at"),
      // Addendum §2: racikan bisa lebih dari satu per rekam medis (racikan harian rawat inap).
      supabase
        .from("compounding_recipes")
        .select("id, recipe_name, dosage_form, total_volume, status")
        .eq("medical_record_id", mrId)
        .order("created_at", { ascending: false }),
      menungguBayar && !visit.checked_out_at && !mrLoadFailed
        ? supabase.rpc("clinic_can_correct_record", { p_record_id: mrId })
        : Promise.resolve({ data: false, error: null }),
      // Riwayat penarikan: siapa, kapan, alasan. Gagal dibaca tidak menghalangi layar (daftar kosong).
      supabase.rpc("clinic_record_withdrawn_items", { p_record_id: mrId }),
    ]) : null,
    examForm && categoriesP && compoundP ? Promise.all([
      loadServiceStaff(supabase, visit.branch_id ?? null),
      daftarDokter(supabase, { branchId: visit.branch_id }),
      loadKatalogRacikan(),
      readCompleteList<MasterRow>((from, to) => supabase
        .from("items").select("id, code, upc, name, unit, sell_price, is_compound_material, item_type, tindakan_kategori, category_id", { count: "exact" })
        .eq("is_active", true).order("name").order("id").range(from, to), "Barang klinik"),
      categoriesP,
      visit.branch_id ? loadBranchGroomingPolicy(supabase, visit.branch_id) : Promise.resolve(null),
      compoundP,
      // Paket (Grup) di daftar Obat. Gagal dibaca = paket tidak ditawarkan; form tetap jalan.
      loadClinicPackages(supabase).catch(() => []),
    ]) : null,
    addendumScope && mrId ? loadRecordAddenda(supabase, mrId) : Promise.resolve<AddendaLoad>({ state: "ok", rows: [] }),
    // K06: kunjungan yang tagihannya sudah Lunas dianggap tutup — rawat inap lewat
    // kunjungan lanjutan. Tagihan yang belum lunas tetap memakai jalur langsung seperti dulu.
    !inpatient && menungguBayar
      ? supabase.from("invoices").select("id, voided_at, paid_status").eq("visit_id", visitId)
      : Promise.resolve({ data: [] as { id: string; voided_at: string | null; paid_status: string }[], error: null }),
    readVisitContinuation(supabase, visitId),
  ]);
  let correctionCheck: { data: unknown; error: unknown } = { data: false, error: null };
  if (recordedData) {
    const [{ data: pi, error: piError }, { data: cr, error: crError }, check, withdrawnRead] = recordedData;
    withdrawn = Array.isArray(withdrawnRead?.data) ? withdrawnRead.data as WithdrawnItem[] : [];
    resep = pi ?? [];
    racikanList = cr ?? [];
    correctionDataFailed = !!(piError || crError);
    correctionCheck = check;
  }
  const serviceStaff = examData?.[0] ?? [];
  const dokterOpsi = examData?.[1] ?? [];
  const providerOpsi = recorded ? [] : performersForService(dokterOpsi, visit.poli);

  // Koreksi hanya bila resep & racikan juga terbaca (syarat lama tetap berlaku).
  const canCorrect = !correctionDataFailed && correctionCheck.data === true && !correctionCheck.error
    && !latestInvoice.error && !latestInvoice.data;
  const invoiceCheck = menungguBayar && mrId ? latestInvoice : { data: null, error: null };
  const canAddRacikan = !!(menungguBayar && !visit.checked_out_at && mrId && !mrLoadFailed
    && !correctionDataFailed && !invoiceCheck.error && !invoiceCheck.data);
  const editing = !!edit && edit === mrId && canCorrect;
  // Tindakan/obat susulan tidak punya jalur tulis sendiri di layar Detail — aturan BMHP
  // dan stok hanya hidup di form yang sudah ada. Tombol di kartu "Tindakan & Racikan"
  // cuma mengantar ke form yang benar, langsung terbuka di tab Tindakan & Racikan.
  //
  // Rawat jalan sengaja diarahkan ke Pembayaran, bukan ke koreksi `?edit=`: koreksi
  // rekam medis (`clinic_correct_unpaid_record`) hanya menerima catatan klinis dan
  // formnya memang tidak punya pemilih obat/jasa, jadi tombol ke sana akan buntu.
  const inpatientAktif = inpatient && !inpatient.discharged_at ? inpatient : null;
  const tambahItemHref = inpatientAktif
    ? `/klinik/rawat-inap/${inpatientAktif.id}/obat-khusus?tab=tindakan`
    : canCorrect && mrId
      ? `/klinik/rekam-medis/${visit.id}/tambah-item`
      : null;
  const tambahItemNota = !tambahItemHref
    ? selesai || visit.checked_out_at ? "Kunjungan sudah selesai — tindakan baru dicatat di kunjungan berikutnya."
      : latestInvoice.data ? "Tagihan sudah dibuat — tambah item lewat koreksi tagihan di Pembayaran."
      : "Tambah tindakan belum bisa dibuka dari sini. Muat ulang halaman, lalu lanjutkan lewat Pembayaran."
    : inpatientAktif ? ""
    : "Rawat jalan: item susulan dicatat di rekam medis dulu, lalu otomatis ikut tagihan di layar Pembayaran.";
  const correction: ClinicalCorrection | undefined = editing && record && mrId ? {
    fullEdit: true, recordId: mrId, revision: record.clinical_revision ?? 0,
    anamnesis: record.anamnesis, diagnosis: record.diagnosis, therapy: record.therapy,
    suhu: record.suhu, berat: record.berat, gejala_klinis: record.gejala_klinis, hasil_penunjang: record.hasil_penunjang,
    penunjang_urls: record.penunjang_urls, follow_up: record.follow_up, catatan_resep: record.catatan_resep,
    prescriptions: resep, compounds: racikanList, withdrawn,
  } : undefined;
  // Any invoice, active or voided: unpaid Edit closes as soon as one ever existed.
  // Klinik-A: bacaan tahap 1 sudah persis query ini (invoice apa pun untuk kunjungan ini),
  // jadi dipakai ulang, bukan dibaca kedua kali.
  const anyInvoice = addendumScope ? latestInvoice : { data: null, error: null };
  const addendumCheck = addendumScope && mrId && anyInvoice.data && !anyInvoice.error && addenda.state === "ok"
    ? await supabase.rpc("clinic_can_add_record_addendum", { p_record_id: mrId }) : { data: false, error: null };
  const canAddAddendum = addendumCheck.data === true && !addendumCheck.error;
  const showAddenda = addenda.state !== "missing" && (canAddAddendum || addenda.rows.length > 0 || addenda.state === "error");
  const { data: savedProvider } = editing && visit.service_provider_id
    ? await supabase.from("employees").select("id,nama,jabatan").eq("id", visit.service_provider_id).maybeSingle()
    : { data: null };

  const STEP_BY_STATUS: Record<string, number> = { Menunggu: 1, Diperiksa: 2, Pembayaran: 5, Selesai: 6 };
  const activeStep = STEP_BY_STATUS[visit.status] ?? 2;

  // Rawat Inap & Racik Obat itu opsional — banyak kunjungan rawat jalan gak pernah
  // lewat situ. Setelah rekam medis tersimpan (recorded), status "sudah lewat tahap
  // ini" dari activeStep gak lagi cukup: kalau datanya emang gak ada, jangan
  // ditampilkan sbg "Selesai" (menyesatkan) — sembunyikan aja dari stepper.
  // Selama masih diperiksa (belum recorded), tetap tampil apa adanya (masih mungkin dipakai).
  const hideRawatInap = recorded && !inpatient;
  const hideRacikObat = recorded && racikanList.length === 0;
  const stepsShown = STEPS.filter(([s]) => !(s === "Rawat Inap" && hideRawatInap) && !(s === "Racik Obat" && hideRacikObat));

  // Daftar obat (form pemeriksaan) + bahan baku (racikan inline, dipakai juga di recorded view)
  // + jasa. Jasa wajib dari master SKU — dokter tidak boleh mengetik jasa bebas.
  type ItemLiteFull = {
    id: string; code?: string | null; upc?: string | null; name: string; unit: string; sell_price: number; stok: number | null;
    is_compound_material: boolean; item_type?: string; tindakan_kategori?: string | null; bmhp_diblokir?: boolean;
    units?: ItemUnit[];
  };
  let obatItems: ItemLiteFull[] = [];
  let bahanItems: ItemLiteFull[] = [];
  let jasaItems: ItemLiteFull[] = [];
  let tindakanItems: ItemLiteFull[] = [];
  let racikanItems: ItemLiteFull[] = [];
  const paketResep: Record<string, ResepPaket> = {};
  const katalogRacikan = examData?.[2] ?? [];
  if (examData) {
    const [, , , masterRows, categories, , compoundRows, packageRows] = examData;
    const compoundIds = new Set(compoundRows.map(item => item.id));
    const itemRows = [...new Map([...masterRows, ...compoundRows].map(item => [item.id, item])).values()];
    const diblokir = new Set(diblokirP ? await diblokirP : []);
    const ids = (itemRows ?? []).map((i) => i.id);

    const skuDetails = await loadClinicSkuDetails(supabase, ids, visit.branch_id);
    const { units: unitMap, prices: hargaMap } = skuDetails;
    const all = (itemRows ?? []).map((i) => ({
      id: i.id as string, code: "code" in i ? i.code as string | null : null, upc: "upc" in i ? i.upc as string | null : null, name: i.name as string, unit: (i.unit as string) ?? "pcs",
      sell_price: hargaCabang(hargaMap, i.id as string, i.unit as string, Number(i.sell_price)),
      stok: stokGudangKlinik(skuDetails, i.id as string),
      units: applyHargaCabang(
        unitOptions(
          { unit: (i.unit as string) ?? "pcs", sell_price: Number(i.sell_price) },
          unitMap.get(i.id as string) ?? [],
        ),
        i.id as string,
        hargaMap,
      ),
      is_compound_material: Boolean(i.is_compound_material),
      item_type: (i.item_type as string) ?? "Persediaan",
      category_id: i.category_id,
      ...(diblokir.has(i.id as string) ? { bmhp_diblokir: true } : {}),
      tindakan_kategori: (i.tindakan_kategori as string | null) ?? null,
    }));
    const groups = splitClinicItems(all, categories, compoundIds);
    jasaItems = groups.jasa;
    tindakanItems = groups.tindakan;
    // Paket tampil di daftar Obat (Anisa, 2 Nov): stoknya = berapa paket yang bisa dibuat
    // dari stok isinya. Paket yang resepnya tidak utuh tidak ditawarkan.
    const stokPer = new Map(all.map(item => [item.id, item.stok]));
    for (const option of packageRows) if (option.resep) paketResep[option.id] = option.resep;
    const paketItems = groups.paket.filter(item => paketResep[item.id]).map(item => ({
      ...item, units: [], stok: stokPaket(paketResep[item.id], id => stokPer.get(id) ?? null),
    }));
    // Urutan daftar tetap urutan master (nama); paket disisipkan di tempatnya.
    const paketById = new Map(paketItems.map(item => [item.id, item]));
    const obatIds = new Set(groups.obat.map(item => item.id));
    obatItems = all.filter(item => obatIds.has(item.id) || paketById.has(item.id)).map(item => paketById.get(item.id) ?? item);
    racikanItems = groups.racikan;
    bahanItems = groups.bahan;
  }

  const consents = (consentRows ?? []) as ConsentRow[];
  const templates = templatesForBranch(
    (tplRows ?? []) as { id: string; nama: string; kategori?: string; branch_id: string | null; is_active: boolean }[],
    (visit.branch_id as string) ?? null,
  );
  const hasPaidInvoice = Array.isArray(activeInvoiceCheck.data)
    && (activeInvoiceCheck.data as { voided_at: string | null; paid_status?: string }[])
      .some((row) => !row.voided_at && row.paid_status === "Lunas");
  const admission = clinicAdmissionReadiness({
    readFailed: !!(consentsError || templatesError || ruleError || inpatientError || mrLoadFailed || activeInvoiceCheck.error),
    hasPaidInvoice,
    status: visit.status, checkedOutAt: visit.checked_out_at ?? null, doctorId: visit.doctor_id ?? null,
    medicalRecordId: mrId, rule: inpatientConsentRule, consents: consentRows ?? [],
  });

  const petIdCode = pet
    ? `RM-${new Date(visit.created_at as string).toISOString().slice(2, 10).replace(/-/g, "")}-${(visit.id as string).slice(0, 4).toUpperCase()}`
    : "—";
  const tglPeriksa = new Date(visit.created_at as string).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

  const groomingPolicy = examData?.[5] ?? null;
  const groomingDoctorRequired = groomingPolicy?.doctorRequired ?? false;
  // Satu pemilik yang datang membawa beberapa hewan: tiap hewan punya rekam medis
  // dan input obatnya sendiri, dokter tinggal pindah tab tanpa balik ke antrian.
  const [saudara, bolehManual] = await Promise.all([saudaraP, bolehManualP]);
  const groomerInfo = groomerP ? await groomerP : null;
  const pemeriksaNama = pemeriksaP ? await pemeriksaP : null;
  const panelUbahDokter = ubahDokterP ? await ubahDokterP : PANEL_UBAH_DOKTER_TERSEMBUNYI;
  const ringkasanPelanggan = ringkasanP ? await ringkasanP : null;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <BackLink href="/klinik/antrian" className="back-btn">
          <i className="ti ti-arrow-left" /> Antrian
        </BackLink>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Rekam Medis</span>
        {visit.pet_id && (
          <Link
            href={`/klinik/rekam-medis/pasien/${visit.pet_id}`}
            data-testid="riwayat-pasien-link"
            title={`Semua kunjungan ${pet?.name ?? "pasien ini"} dalam satu halaman`}
            style={{ marginLeft: "auto", fontSize: 12, fontWeight: 600, color: "var(--posb)", textDecoration: "none" }}
          >
            <i className="ti ti-history" /> Riwayat pasien{pet?.name ? ` · ${pet.name}` : ""}
          </Link>
        )}
      </div>

      {/* Tab per hewan — muncul hanya kalau pemilik ini datang membawa lebih dari
          satu hewan hari ini. Tiap tab kunjungan tersendiri: rekam medis, resep,
          dan racikannya tidak tercampur. */}
      {saudara.length > 1 && (
        <div style={{ display: "flex", gap: 6, marginBottom: 11, flexWrap: "wrap", alignItems: "center" }}>
          {saudara.map((s, i) => {
            const aktif = s.visitId === visitId;
            const beres = s.status === "Pembayaran" || s.status === "Selesai";
            return (
              <Link key={s.visitId} href={`/klinik/rekam-medis/${s.visitId}`} style={tabHewan(aktif)}>
                <i className={`ti ${beres ? "ti-circle-check" : "ti-paw"}`} style={{ marginRight: 5 }} />
                {s.hewan || `Hewan ${i + 1}`}
              </Link>
            );
          })}
          <span style={{ fontSize: 11, color: "var(--td)" }}>
            {cust?.name ?? "Pemilik ini"} membawa {saudara.length} hewan hari ini — rekam medis & obat diisi per hewan.
          </span>
        </div>
      )}

      {/* Racikan & penyimpanan rekam medis: kekurangan stok pakai popup khusus,
          sisanya tetap dialog umum. Hanya satu dialog yang boleh terbuka. */}
      <StokKurangDariPesan pesan={error} />
      <Popup message={adalahKekuranganStok(error) ? null : error} />
      {visit.archived_at && <div className="p2ban" role="alert"><i className="ti ti-archive" /> Kunjungan ini diarsipkan{visit.archive_reason ? ` (${visit.archive_reason})` : ""}. Tidak dapat diperiksa, dicatat atau dibayar sampai dipulihkan oleh pemilik/admin dari tab Diarsipkan di Antrian.</div>}
      {success === "correction" && <div className="p2ban" role="status">Koreksi catatan klinis tersimpan.</div>}
      {success === "susulan" && <div className="p2ban" role="status" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Item susulan tersimpan di rekam medis dan otomatis ikut tagihan di layar Pembayaran.</div>}
      {success === "followup" && <div className="p2ban" role="status" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Follow up tersimpan dan sudah masuk daftar Klinik → Follow up.</div>}
      {success === "addendum" && <div className="p2ban" role="status">Adendum rekam medis tersimpan; catatan asli, tagihan, dan stok tidak berubah.</div>}
      {success === "lanjutan" && (
        <div className="p2ban" role="status" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Kunjungan lanjutan rawat inap dibuka. Tandatangani persetujuan rawat inap, lalu masukkan pasien di bagian Rawat inap di bawah.
        </div>
      )}
      {continuation.sourceVisit && (
        <div className="p2ban" style={{ justifyContent: "space-between" }}>
          <span><i className="ti ti-link" /> Lanjutan rawat inap dari kunjungan rawat jalan{continuation.sourceVisit.created_at ? ` ${fmtDaftar(continuation.sourceVisit.created_at)}` : ""}. Tagihan kunjungan asal tidak diubah; biaya rawat inap ditagih di kunjungan ini.</span>
          <Link href={`/klinik/rekam-medis/${continuation.sourceVisit.id}`} className="btn-def" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>Rekam medis asal</Link>
        </div>
      )}
      {edit && !editing && <div className="p2ban" role="alert">Koreksi belum dapat dibuka. Periksa akses, status kunjungan, dan muat ulang data pemeriksaan.</div>}
      {racikan === "dibuat" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Racikan dibuat — stok bahan terpotong, worklist apoteker terupdate.
        </div>
      )}
      {racikan === "void" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Racikan di-void, stok bahan dikembalikan. Buat racikan baru bila perlu.
        </div>
      )}
      {success === "consent" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Form persetujuan dibuat — minta pemilik menandatangani.
        </div>
      )}
      {success === "ttd" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Form persetujuan ditandatangani.
        </div>
      )}
      {success === "referral" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Referral tersimpan dan masuk audit kunjungan.
        </div>
      )}

      {/* Stepper status kunjungan (§3.4) — ikon + sub-status (ala referensi) */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 0 }}>
          {stepsShown.map(([s, ic], shownI) => {
            const i = STEPS.findIndex(([name]) => name === s); // index asli — activeStep dihitung dari 6 tahap, bukan yg tampil
            const done = i < activeStep;
            const active = i === activeStep;
            const on = done || active;
            const sub = done ? "Selesai" : active ? "Proses" : "Belum";
            return (
              <div key={s} style={{ display: "flex", alignItems: "flex-start", flex: shownI < stepsShown.length - 1 ? 1 : "0 0 auto" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                  <span style={{
                    width: 34, height: 34, borderRadius: "50%", flexShrink: 0,
                    background: on ? "var(--posb)" : "#f3f4f6",
                    color: on ? "#fff" : "var(--td)",
                    border: active ? "2px solid #93c5fd" : "none",
                    display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16,
                  }}>
                    {done ? <i className="ti ti-check" /> : <i className={`ti ${ic}`} />}
                  </span>
                  <div style={{ lineHeight: 1.2 }}>
                    <div style={{ fontSize: 11.5, fontWeight: active ? 700 : 500, color: on ? "var(--posb)" : "var(--tm)" }}>{s}</div>
                    <div style={{ fontSize: 9.5, color: active ? "var(--posb)" : "var(--td)" }}>{sub}</div>
                  </div>
                </div>
                {shownI < stepsShown.length - 1 && (
                  <div style={{ flex: 1, height: 2, background: done ? "var(--posb)" : "var(--bd)", margin: "16px 9px 0" }} />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {ringkasanPelanggan && <RingkasanPelangganKlinik cust={ringkasanPelanggan.cust} loyalti={ringkasanPelanggan.loyalti} />}

      {/* Identitas pasien — hanya di mode read-only (form input punya kartu pasien sendiri) */}
      {recorded && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 28px" }}>
            <Field label="Pasien" value={`${pet?.name ?? "—"} · ${pet?.species ?? ""}${pet?.breed ? " / " + pet.breed : ""}`} />
            <Field label="Berat" value={pet?.weight ? `${pet.weight} kg` : "—"} />
            <Field label="Pemilik" value={`${cust?.name ?? "—"} · ${cust?.phone ?? ""}`} />
            <Field label="Poli" value={visit.poli} />
            {visit.dokter && <Field label="Dokter" value={visit.dokter} />}
            {panelUbahDokter.boleh && (
              <div data-testid="rekam-ubah-dokter" style={{ alignSelf: "flex-end" }}>
                <UbahDokterPJ visitId={visitId} dokterSekarang={visit.dokter ?? null} dokter={panelUbahDokter.dokter} />
              </div>
            )}
            <GroomerHeaderField info={groomerInfo} />
            <PemeriksaHeaderField nama={pemeriksaNama} />
            <Field label="Keluhan" value={visit.keluhan ?? "—"} />
          </div>
        </div>
      )}

      {recorded && (
        <div className="card" style={{ marginBottom: 12, fontSize: 11 }}>
          <div className="card-hd"><i className="ti ti-timeline" style={{ color: "var(--posb)" }} /> Waktu layanan</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 22px", color: "var(--tm)" }}>
            <span>Sumber: <b style={{ color: "var(--tx)" }}>{visit.source === "booking" ? "Booking" : "Walk-in"}</b></span>
            <span>Check-in: <b style={{ color: "var(--tx)" }}>{visit.checked_in_at ? fmtDaftar(visit.checked_in_at) : "Belum tercatat"}</b></span>
            <span>Mulai: <b style={{ color: "var(--tx)" }}>{visit.service_started_at ? fmtDaftar(visit.service_started_at) : "Belum tercatat"}</b></span>
            <span>Selesai: <b style={{ color: "var(--tx)" }}>{visit.service_finished_at ? fmtDaftar(visit.service_finished_at) : "Belum tercatat"}</b></span>
            <span>Check-out: <b style={{ color: "var(--tx)" }}>{visit.checked_out_at ? fmtDaftar(visit.checked_out_at) : "Belum tercatat"}</b></span>
          </div>
        </div>
      )}

      {recorded && !editing ? (
        <>
          {menungguBayar ? (
            <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", justifyContent: "space-between" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <i className="ti ti-clock-dollar" /> Pemeriksaan selesai — menunggu pembayaran.
              </span>
              <Link href={`/klinik/pembayaran/${visit.id}`} className="btn-acc"
                style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
                Lanjut ke Pembayaran <i className="ti ti-arrow-right" />
              </Link>
            </div>
          ) : (
            <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
              <i className="ti ti-circle-check" /> Kunjungan selesai. Rekam medis terkunci (read-only).
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
            <Link href={`/klinik/rekam-medis/${visit.id}/dokumen`} className="btn-acc" style={{ textDecoration: "none", background: "var(--posb)" }}>
              <i className="ti ti-file-text" /> Cetak Rekam Medis
            </Link>
          </div>
          <div className="grid2">
            <div className="card">
              <div className="card-hd" style={{ justifyContent: "space-between" }}><span><i className="ti ti-stethoscope" style={{ color: "var(--acc)" }} /> Hasil pemeriksaan</span>
                {canCorrect && <Link href={`/klinik/rekam-medis/${visit.id}?edit=${mrId}`} className="btn-def"><i className="ti ti-edit" /> Edit</Link>}
              </div>
              <ReadField label="Anamnesis / catatan klinis" value={record?.anamnesis} />
              <ReadField label="Diagnosa" value={record?.diagnosis} />
              <ReadField label="Terapi / tindakan" value={record?.therapy} />
            </div>
            <div className="card">
              <div className="card-hd" style={{ justifyContent: "space-between" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <i className="ti ti-prescription" style={{ color: "#16a34a" }} /> Resep obat
                </span>
                <Link href={`/klinik/rekam-medis/${visit.id}/resep`} className="btn-def"
                  style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <i className="ti ti-printer" /> Cetak resep
                </Link>
              </div>
              {resep.length === 0 ? (
                <div style={{ fontSize: 11, color: "var(--td)" }}>Tidak ada resep.</div>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr><th>Obat</th><th style={{ textAlign: "center" }}>Qty</th><th>Aturan pakai</th></tr>
                  </thead>
                  <tbody>
                    {resep.map((r, i) => (
                      <tr key={i}>
                        <td style={{ fontWeight: 500 }}>{r.nama_obat}{(r.jenis === "jasa" || r.service_performers != null) && <div style={{fontSize:10}}>{servicePerformerNames(r.service_performers).join(" · ")}</div>}
                          {labelSusulan(r) && <div style={{ fontSize: 10, color: "#b45309" }}>{labelSusulan(r)}</div>}</td>
                        <td style={{ textAlign: "center" }}>{r.qty}</td>
                        <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.aturan_pakai ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {withdrawn.length > 0 && <div data-item-ditarik style={{ marginTop: 8, fontSize: 11, color: "var(--tm)" }}>
                <div style={{ fontWeight: 700 }}>Item ditarik (tidak ditagih)</div>
                {withdrawn.map(w => <div key={w.id} style={{ marginTop: 2 }}>
                  <s>{w.nama_obat} · {w.qty} {w.satuan ?? ""}</s>
                  <span> — Ditarik oleh {w.withdrawn_by_name ?? "pengguna"}{w.withdrawn_at ? `, ${new Date(w.withdrawn_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}` : ""}, alasan: {w.reason ?? "—"}</span>
                </div>)}
              </div>}
            </div>
          </div>

          {showAddenda && <section className="card" style={{ marginTop: 12 }}>
            <div className="card-hd"><span><i className="ti ti-file-plus" style={{ color: "var(--acc)" }} /> Adendum diagnosa / terapi</span></div>
            <p style={{ fontSize: 11, color: "var(--tm)" }}>Tagihan sudah pernah terbit, jadi hasil pemeriksaan asli dikunci. Tambahan dicatat terpisah beserta nama dan waktunya; tagihan, obat, dan stok tidak berubah.</p>
            {addenda.state === "error" && <p role="alert">Riwayat adendum belum dapat dimuat. Muat ulang sebelum mencetak rekam medis.</p>}
            {addenda.rows.map(row => <div key={row.id} style={{ borderTop: ".5px solid var(--bd)", paddingTop: 8, marginTop: 8, fontSize: 11.5 }}>
              <div><b>{addendumAuthor(row)}</b> · {new Date(row.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</div>
              {row.diagnosis_addendum && <div>Diagnosa: {row.diagnosis_addendum}</div>}
              {row.therapy_addendum && <div>Terapi: {row.therapy_addendum}</div>}
              {row.reason && <div style={{ color: "var(--tm)" }}>Alasan: {row.reason}</div>}
            </div>)}
            {canAddAddendum && mrId && <TransactionForm userId={draftUserId} scope={`clinical-addendum:${visitId}:${mrId}`} action={tambahAdendumRekamMedis}>
              <input type="hidden" name="visitId" value={visitId} />
              <input type="hidden" name="medical_record_id" value={mrId} />
              <label className="flab" htmlFor="addendum-diagnosis">Tambahan diagnosa</label>
              <textarea id="addendum-diagnosis" className="fi" name="diagnosis_addendum" maxLength={4000} rows={2} />
              <label className="flab" htmlFor="addendum-therapy">Tambahan terapi</label>
              <textarea id="addendum-therapy" className="fi" name="therapy_addendum" maxLength={4000} rows={2} />
              <label className="flab" htmlFor="addendum-reason">Alasan (opsional)</label>
              <input id="addendum-reason" className="fi" name="reason" maxLength={1000} />
              <SubmitButton className="btn-acc" pendingText="Mencatat adendum…">Catat adendum</SubmitButton>
            </TransactionForm>}
          </section>}

          {/* Racik obat (Addendum §2) — bisa >1 racikan per rekam medis (racikan harian rawat inap). */}
          <div className="card" style={{ marginTop: 12 }}>
            <div className="card-hd" style={{ justifyContent: "space-between" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <i className="ti ti-flask" style={{ color: "#7c3aed" }} /> Tindakan &amp; Racikan
              </span>
              {tambahItemHref && (
                <Link href={tambahItemHref} aria-label="Tambah tindakan / obat" className="btn-acc" style={{ textDecoration: "none" }}>
                  <i className="ti ti-plus" /> Tambah tindakan / obat
                </Link>
              )}
            </div>
            {tambahItemNota && (
              <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 8 }}>{tambahItemNota}</div>
            )}
            {racikanList.length === 0 ? (
              <div style={{ fontSize: 11, color: "var(--td)" }}>Belum ada racikan untuk kunjungan ini.</div>
            ) : (
              <table className="tbl">
                <thead><tr><th>Racikan</th><th>Bentuk</th><th>Jumlah</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {racikanList.map((c) => (
                    <tr key={c.id}>
                      <td style={{ fontWeight: 500 }}>{c.recipe_name}</td>
                      <td style={{ fontSize: 11, textTransform: "capitalize" }}>{c.dosage_form}</td>
                      <td style={{ fontSize: 11 }}>{c.total_volume}</td>
                      <td><span className={`bge ${c.status === "handed_over" ? "g" : c.status === "ready" ? "b" : c.status === "void" ? "r" : "o"}`}>
                        {c.status === "pending" ? "Menunggu diracik" : c.status === "ready" ? "Siap diserahkan" : c.status === "handed_over" ? "Diserahkan" : "Void"}
                      </span></td>
                      <td>
                        <Link href={`/klinik/racik/${c.id}`} className="btn-def" style={{ padding: "3px 9px", fontSize: 10, textDecoration: "none" }}>
                          Detail
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {mrId && canAddRacikan && (
              <div style={{ marginTop: 10 }}>
                <RacikanInline key={`${visit.id}:${mrId}`} visitId={visit.id} medicalRecordId={mrId} bahanItems={bahanItems} bolehManual={bolehManual} />
              </div>
            )}
          </div>

          <div id="persetujuan-rawat-inap" style={{ marginTop: 12, scrollMarginTop: 20 }}>
            {consentsError || templatesError ? <div className="card" role="alert"><p>Data persetujuan belum dapat dimuat lengkap. Muat ulang sebelum membuat atau menandatangani form baru.</p><Link className="back-btn" href={`/klinik/rekam-medis/${encodeURIComponent(visitId)}`}>Muat ulang persetujuan</Link></div> : <ConsentSection visitId={visit.id as string} consents={consents} templates={templates} />}
          </div>

          <FollowUpPanel visitId={visit.id as string} rows={(followUpRead?.data ?? []) as FollowUpKunjungan[]}
            loadFailed={!!followUpRead?.error} bolehTambah={!visit.archived_at} />

          <ReferralPanel key={visit.id} visitId={visit.id as string} referrals={(referralRows ?? []) as { id: string; direction: string; facility: string; reason: string; notes: string | null; referred_at: string }[]} />

          {/* Rawat inap (Addendum §3) — popup "Catatan Rawat Inap" design klinik/07 sebagai card inline. */}
          <div className="card" style={{ marginTop: 12 }}>
            <div className="card-hd" style={{ justifyContent: "space-between" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <i className="ti ti-bed" style={{ color: "var(--acc)" }} /> Rawat inap
              </span>
              {inpatient && (
                <Link href={`/klinik/rawat-inap/${inpatient.id}`} className="btn-acc"
                  style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <i className="ti ti-eye" /> Lihat Detail Rawat Inap
                </Link>
              )}
            </div>
            {inpatient ? (
              <div style={{ fontSize: 11.5, color: "var(--tm)" }}>
                Pasien {inpatient.discharged_at ? "pernah dirawat inap (sudah keluar)" : "sedang dirawat inap"} — kondisi terakhir:{" "}
                <span className={`bge ${inpatient.condition_status === "kritis" || inpatient.condition_status === "rip" ? "r" : inpatient.condition_status === "sembuh" ? "b" : "g"}`}>
                  {inpatient.condition_status}
                </span>
              </div>
            ) : null}
            {!inpatient && continuation.continuations.length > 0 && (
              <div style={{ fontSize: 11.5, color: "var(--tm)", marginBottom: 8, display: "flex", flexWrap: "wrap", gap: 6 }}>
                Lanjutan rawat inap dari kunjungan ini:
                {continuation.continuations.map((c) => (
                  <Link key={c.id} href={`/klinik/rekam-medis/${c.id}`}>{fmtDaftar(c.created_at)}</Link>
                ))}
              </div>
            )}
            {inpatient ? null : admission.continueFromClosed ? (
              <TransactionForm userId={draftUserId} scope={`inpatient-continue:${visitId}`} action={continueToInpatient} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <input type="hidden" name="visitId" value={visit.id} />
                <input type="hidden" name="request_key" defaultValue={randomUUID()} data-draft-state />
                <div role="status" style={{ width: "100%", fontSize: 12, color: "var(--tm)" }}><p>{admission.reason}</p></div>
                <SubmitButton className="btn-acc" icon="ti-bed" pendingText="Memproses…">Lanjutkan ke Rawat Inap</SubmitButton>
              </TransactionForm>
            ) : (
              <TransactionForm userId={draftUserId} scope={`inpatient-admit:${visitId}`} action={admitInpatient} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <input type="hidden" name="visitId" value={visit.id} />
                <input type="hidden" name="request_key" defaultValue={randomUUID()} data-draft-state />
                <div style={{ flex: 1, minWidth: 170 }}>
                  <label className="flab">Tipe rawat inap *</label>
                  <select className="fi" name="stay_type" defaultValue="sakit" required>
                    {STAY_TYPES.map((t) => <option key={t} value={t}>{STAY_TYPE_LABEL[t]}</option>)}
                  </select>
                </div>
                <div style={{ flex: 2, minWidth: 240 }}>
                  <label className="flab">Rencana tindakan dari dokter PIC *</label>
                  <input className="fi" name="treatment_plan" required maxLength={4000} placeholder="mis. Infus, monitoring intensif 3 hari, terapi antibiotik" />
                </div>
                <div style={{ flex: 1, minWidth: 140 }}>
                  <label className="flab">Dokter PIC</label>
                  <input className="fi" name="doctor_name" readOnly defaultValue={visit.dokter ?? ""} placeholder="Drh. ..." />
                </div>
                {!admission.canAdmit && <div role="status" style={{width:"100%",fontSize:12,color:"#b45309"}}><p>{admission.reason}</p>{admission.consentAction&&<a className="back-btn" href="#persetujuan-rawat-inap">Periksa persetujuan khusus Rawat Inap</a>}</div>}
                <SubmitButton className="btn-acc" icon="ti-bed" pendingText="Memproses…" disabled={!admission.canAdmit}>Masukkan Rawat Inap</SubmitButton>
              </TransactionForm>
            )}
          </div>
        </>
      ) : (
        <RekamForm
          service={visit.poli}
          tabAwal={tab}
          key={`${user?.id ?? ""}:${visitId}:${correction ? `${correction.recordId}:${correction.revision}` : "initial"}`}
          correction={correction}
          visitId={visit.id}
          requestKey={randomUUID()}
          draftUserId={user?.id ?? ""}
          petId={visit.pet_id}
          serviceStaff={serviceStaff}
          groomingDoctorRequired={groomingDoctorRequired}
          groomingApplies={groomingPolicy?.applies ?? false}
          dokterOpsi={dokterOpsi}
          paketResep={paketResep}
          currentWeight={pet?.weight ?? null}
          items={obatItems}
          racikanItems={racikanItems}
          bahanItems={bahanItems}
          jasaItems={jasaItems}
          tindakanItems={tindakanItems}
          katalogRacikan={katalogRacikan}
          bolehManual={bolehManual}
          patient={{
            name: pet?.name ?? "—",
            species: pet?.species ?? "—",
            breed: pet?.breed ?? null,
            noRM: petIdCode,
            tglPeriksa,
            dokter: visit.dokter ?? "",
            dokterId: visit.doctor_id ?? null,
            providerId: visit.service_provider_id ?? null,
            owner: cust?.name ?? "—",
            phone: cust?.phone ?? "—",
            address: cust?.address ?? "—",
            tier: cust?.tier ?? "—",
            keluhan: visit.keluhan ?? null,
            photo: pet?.photo_url ?? null,
          }}
          providerOpsi={savedProvider ? [savedProvider] : providerOpsi}
        />
      )}
    </>
  );
}

// Bentuk tab disamakan dengan tab hewan di layar registrasi — dokter melihat
// pola yang sama di dua layar yang berurutan.
function tabHewan(active: boolean): React.CSSProperties {
  return {
    display: "inline-flex", alignItems: "center",
    padding: "5px 10px", borderRadius: 7, fontSize: 11.5, fontWeight: 600,
    background: active ? "#eff6ff" : "var(--sf1)",
    color: active ? "var(--posb)" : "var(--tm)",
    border: `.5px solid ${active ? "#bfdbfe" : "var(--bd)"}`,
  };
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: 9.5, color: "var(--td)" }}>{label}</div>
      <div style={{ fontSize: 12 }}>{value}</div>
    </div>
  );
}

function ReadField({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 10, color: "var(--td)", marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 12, color: "var(--tx)", whiteSpace: "pre-wrap" }}>{value || "—"}</div>
    </div>
  );
}
