import { HandoffPanel } from "./HandoffPanel";
import { RacikanPasien } from "./RacikanPasien";
import { bacaRacikanKunjungan } from "./racikan-pasien";
import { RiwayatObat, bacaRiwayatObat } from "./riwayat-obat";
import { LogRowAction } from "./LogRowAction";
import { loadInpatientHandoff } from "@/lib/inpatient-handoff";
import { allowedBranchIds, canUseBranch } from "@/lib/branch-access";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { ObatKhusus } from "./ObatKhusus";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { CONDITION_LABEL, ripWaMessage, type Condition, hariRawatInap, isTerminal } from "@/lib/inpatient";
import { hasSignedConsent, templatesForBranch } from "@/lib/consent";
import { changeCondition, sendRipWa } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";
import { readStayTypes, readVisitContinuation, STAY_TYPE_LABEL } from "@/lib/inpatient-stay";
import { loadInpatientMedicationHistory } from "@/lib/inpatient-medication-history";
import { PanelKandang } from "@/components/kandang/PanelKandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { catatWaktu, mulai } from "@/lib/u07-waktu";
import { ringkasBelumDitagih } from "@/lib/tagihan-berjalan-server";
import { bacaBolehKoreksiVisit, putuskanBolehKoreksiVisit } from "@/lib/koreksi-visit-akses";
import { muatPanelUbahDokter } from "@/lib/ubah-dokter-pj-server";
import { UbahDokterPJ } from "@/components/UbahDokterPJ";
import { isAdminRole } from "@/lib/peran-admin";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

const COND_BADGE: Record<string, string> = { stabil: "g", kritis: "r", sembuh: "b", rip: "r", pulang_paksa: "o" };
// warna box KONDISI besar (referensi): stabil hijau, kritis merah, sembuh biru, rip merah.
const COND_BOX: Record<string, { fg: string; bg: string; bd: string }> = {
  stabil: { fg: "#15803d", bg: "#f0fdf4", bd: "#bbf7d0" },
  kritis: { fg: "#b91c1c", bg: "#fef2f2", bd: "#fca5a5" },
  sembuh: { fg: "var(--posb)", bg: "#eff6ff", bd: "#bfdbfe" },
  rip: { fg: "#b91c1c", bg: "#fef2f2", bd: "#fca5a5" },
  pulang_paksa: { fg: "#92400e", bg: "#fffbeb", bd: "#fcd34d" },
};

function petAge(dob: string | null | undefined): string | null {
  if (!dob) return null;
  const d = new Date(dob), now = new Date();
  let months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if (now.getDate() < d.getDate()) months--;
  if (months < 0) return null;
  const y = Math.floor(months / 12), m = months % 12;
  return y >= 1 ? `${y} Tahun ${m} Bulan` : `${m} Bulan`;
}

// Detail rawat inap: laporan harian append-only + ubah kondisi + review WA RIP.
// Designs: klinik/09 (laporan), klinik/10 (form harian + "Tambah Kondisi: Sembuh, Stabil, Kritis, RIP").
export default async function RawatInapDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; success?: string; wa?: string; pulang?: string; kandang?: string }>;
}) {
  const { id } = await params;
  const { error, success, wa, pulang, kandang: kandangMasuk } = await searchParams;
  const supabase = await createClient();
  const waktu = catatWaktu("detailRawatInap", id);
  // U07: data induk dibaca bersamaan dengan pengguna & hak cabangnya. Tidak ada bacaan
  // anak (konsultasi, log, obat, dll.) yang dimulai sebelum penjaga cabang lolos.
  const recP = mulai(supabase
    .from("inpatient_records")
    .select(`id, condition_status, treatment_plan, doctor_name, doctor_id, admitted_at, discharged_at, visit_id, branch_id,
      branches(name), visits(id, poli, keluhan, created_at, pets(name, species, breed, dob, weight, photo_url), customers(name, phone, address))`)
    .eq("id", id).maybeSingle());
  const { data: { user: draftUser } } = await supabase.auth.getUser();
  if (!draftUser) notFound();
  const draftUserId = draftUser.id;
  const [allowedBranches, { data: rec }] = await Promise.all([allowedBranchIds(supabase,draftUser.id), recP]);
  if (!rec || !canUseBranch(allowedBranches,String(rec.branch_id))) notFound();
  waktu.tandai("induk");

  const visit = one(rec.visits as Rel<{ id: string; poli: string; keluhan: string | null; created_at: string; pets: Rel<{ name: string; species: string | null; breed: string | null; dob: string | null; weight: number | null; photo_url: string | null }>; customers: Rel<{ name: string; phone: string; address: string | null }> }>);
  const pet = one(visit?.pets ?? null);
  const cust = one(visit?.customers ?? null);
  const branch = one(rec.branches as Rel<{ name: string }>);

  // Reads below depend only on the parent that already passed the branch guard, so they run together.
  // U07: tipe inap, asal kunjungan dan riwayat obat khusus ikut gelombang ini (dulu
  // menyusul berurutan, dan Obat Khusus membaca pengguna sekali lagi).
  const [handoff, { data: consentRows }, { data: paksaTemplates, error: paksaTemplatesError }, { data: logs }, { data: statusLog }, { data: me }, stayTypes, continuation, medicationHistory, belumDitagih, racikanPasien, riwayatObat, koreksiDibaca, panelUbahDokter, papanKandang] = await Promise.all([
    loadInpatientHandoff(supabase,String(rec.visit_id),String(rec.branch_id)),
    // Rawat inap = tindakan berisiko. Sistem belum bisa mendeteksi jenis tindakan otomatis
    // (jasa masih teks bebas), jadi ini peringatan — bukan pemblokir (spec 2026-07-20).
    supabase.from("consents").select("status, kategori, signed_at").eq("visit_id", rec.visit_id as string),
    // Tanpa template Pulang Paksa staf tidak bisa membuat formnya; arahkan ke pengelola template.
    supabase.from("consent_templates").select("id, branch_id, is_active").eq("kategori", "Pulang Paksa").eq("is_active", true),
    supabase.from("inpatient_daily_logs").select("id, log_date, condition_note, tindakan, keterangan, doctor_name, paramedic_name, created_at, updated_at, makan, minum, bab, pipis, berat, suhu, foto_url, komunikasi_owner, komunikasi_via")
      .eq("inpatient_record_id", id).order("created_at", { ascending: false }),
    supabase.from("inpatient_status_log").select("previous_status, new_status, notes, changed_at, profiles(full_name)")
      .eq("inpatient_record_id", id).order("changed_at", { ascending: false }),
    // Same signed-in user as the guard above; no second auth read.
    supabase.from("profiles").select("role").eq("id", draftUserId).maybeSingle(),
    // K14 tipe & K06 asal kunjungan: dibaca toleran (aman sebelum migrasi terpasang).
    readStayTypes(supabase, [id]),
    readVisitContinuation(supabase, String(rec.visit_id)),
    // Gagal/terpotong = null; Obat Khusus lalu menampilkan peringatan, bukan daftar kosong.
    loadInpatientMedicationHistory(supabase, id),
    // Biaya yang sudah tercatat tapi belum ditagih — diperlihatkan SEBELUM pasien pulang.
    ringkasBelumDitagih(supabase, String(rec.visit_id)),
    // Satu query racikan kunjungan ini; gagal baca = null ("tidak terbaca").
    bacaRacikanKunjungan(supabase, String(rec.visit_id)),
    // Ringkasan obat/racikan/BMHP urut tanggal, hanya baca.
    bacaRiwayatObat(supabase, String(rec.visit_id)),
    // A5: izin "Koreksi visit rawat inap" hanya dibutuhkan setelah pasien pulang (tombol koreksi & edit catatan).
    rec.discharged_at ? bacaBolehKoreksiVisit(supabase) : Promise.resolve(null),
    // Tombol "Ubah dokter" (koreksi dokter PJ salah input); gagal baca apa pun = tombol tersembunyi.
    muatPanelUbahDokter(supabase, { branchId: String(rec.branch_id), dokterSekarang: (rec as { doctor_id?: string | null }).doctor_id ?? null }),
    // Nomor kandang & catat cepat; null = belum terpasang, bagian itu tidak tampil.
    rec.discharged_at ? Promise.resolve(null) : muatPapanKandang(supabase, String(rec.branch_id)),
  ]);
  waktu.tandai("anak");
  const consentBelum = !hasSignedConsent((consentRows ?? []) as { status: string }[]);
  const paksaConsentSigned = (consentRows ?? []).some((c) => c.status === "sudah_ttd" && c.kategori === "Pulang Paksa" && !!c.signed_at && new Date(c.signed_at).getTime() >= new Date(rec.admitted_at).getTime());
  // Gagal baca = jangan menuduh template hilang; banner biasa tetap tampil.
  const paksaTemplateMissing = !paksaTemplatesError
    && templatesForBranch((paksaTemplates ?? []) as { branch_id: string | null; is_active: boolean }[], String(rec.branch_id)).length === 0;

  waktu.selesai();
  const stayType = stayTypes.get(id) ?? "sakit";
  const cond = rec.condition_status as Condition;
  const isDoctor = me?.role === "DOCTOR";
  const canManageTemplates = me?.role === "OWNER" || isAdminRole(me?.role);
  const active = !rec.discharged_at;
  // A5 (meeting 12 Nov 2026): setelah pulang/RIP, Owner / pemegang izin tetap bisa menambah & mengoreksi catatan visit (alasan wajib).
  const bolehKoreksi = !active && putuskanBolehKoreksiVisit(koreksiDibaca, me?.role);
  // Datang dari tombol "Pulangkan" di daftar: pilihan kondisi dipilihkan ke Sembuh / Boleh Pulang
  // supaya staf tinggal menekan Simpan Kondisi. Tidak memulangkan apa pun sebelum disimpan.
  const mauPulang = pulang === "1" && active && !isTerminal(cond);
  const pilihanAwal: Condition = mauPulang ? "sembuh" : cond;
  const age = petAge(pet?.dob);
  const box = COND_BOX[cond] ?? COND_BOX.stabil;
  const admitDate = new Date(rec.admitted_at);
  const noRM = visit
    ? `R/${new Date(visit.created_at).getFullYear()}/${new Date(visit.created_at).toISOString().slice(5, 10).replace("-", "")}/${(rec.visit_id as string).slice(0, 3).toUpperCase()}`
    : "—";
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric" });
  const fmtT = (iso: string) => new Date(iso).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <div style={{ marginBottom: 4 }}>
        <BackLink href="/klinik/rawat-inap" className="back-btn"><i className="ti ti-arrow-left" /> Status Rawat Inap</BackLink>
      </div>

      {/* Judul besar (gaya referensi) */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className="ti ti-bed" style={{ fontSize: 22, color: "var(--posb)" }} />
        </div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>LAPORAN RAWAT INAP</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>Jika pasien dirawat inap, dibuat laporan harian</div>
        </div>
      </div>

      {error && <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {error}</div>}
      {visit && (belumDitagih.baris > 0 || !belumDitagih.terbaca) && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", justifyContent: "space-between" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <i className="ti ti-receipt-off" />
            {belumDitagih.terbaca ? (
              <>
                {belumDitagih.baris} biaya sudah tercatat tapi <b>belum ditagih</b> (± Rp {Math.round(belumDitagih.nilai).toLocaleString("id-ID")}, belum termasuk PPN).
                {active ? " Periksa sebelum memulangkan pasien — kepulangan tetap boleh walau masih ada sisa tagihan." : " Pasien sudah pulang; sisanya masih bisa ditagih bertahap."}
              </>
            ) : (
              <>Biaya belum ditagih tidak dapat dihitung sekarang — periksa langsung di layar tagihan sebelum memulangkan pasien.</>
            )}
          </span>
          <Link href={`/klinik/pembayaran/${rec.visit_id}`} className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
            Buka tagihan
          </Link>
        </div>
      )}
      {success === "admit" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Pasien masuk rawat inap.</div>}
      {(success === "kandang" || success === "kandang-kosong") && <div role="status" className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> {success === "kandang" ? "Nomor kandang tersimpan." : "Kandang dikosongkan."}</div>}
      {success === "log" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Laporan harian tercatat (append-only).</div>}
      {success === "logedit" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Catatan dikoreksi — isi lama tersimpan di riwayat koreksi.</div>}
      {success === "status" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> {active ? "Kondisi pasien diperbarui & tercatat di log." : "Pasien sudah dipulangkan & tercatat di log — tidak tampil lagi di daftar Sedang Dirawat."}</div>}
      {success === "wa" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-brand-whatsapp" /> WA duka terkirim ke pemilik.</div>}
      {success === "rxbukti" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>Bukti obat biasa tercatat.</div>}
      {success === "rxbuktibatal" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>Bukti obat biasa dibatalkan dan tersimpan di riwayat.</div>}
      {success === "obat" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Protokol obat ditambahkan.</div>}
      {success === "dosis" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Pemberian obat tercatat beserta nama pemberinya.</div>}
      {success === "stopobat" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Protokol obat dihentikan.</div>}
      {success === "dosisbatal" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Catatan pemberian ditandai batal — jejaknya tetap tersimpan.</div>}
      {consentBelum && (
        <div className="p2ban" style={{ justifyContent: "space-between" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <i className="ti ti-file-alert" /> Belum ada form persetujuan yang ditandatangani untuk kunjungan ini.
          </span>
          {visit && (
            <Link href={`/klinik/rekam-medis/${visit.id}`} className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
              Buat Form Persetujuan
            </Link>
          )}
        </div>
      )}

      {/* Review WA RIP — spec §3: single doctor approval + review sebelum kirim, BUKAN auto-send. */}
      {cond === "rip" && wa === "review" && (
        <div className="card" style={{ marginBottom: 12, borderColor: "#fca5a5", background: "#fff7f7" }}>
          <div style={{ fontSize: 11.5, fontWeight: 700, color: "#b91c1c", marginBottom: 6 }}>
            <i className="ti ti-brand-whatsapp" /> REVIEW PESAN WA SEBELUM KIRIM (template duka — bukan template rutin)
          </div>
          <pre style={{ fontSize: 11, whiteSpace: "pre-wrap", background: "#fff", border: ".5px solid var(--bd)", borderRadius: 8, padding: 12, fontFamily: "inherit" }}>
            {ripWaMessage(pet?.name ?? "anabul Anda", cust?.name ?? "Pemilik", branch?.name ?? null)}
          </pre>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <form action={sendRipWa}>
              <input type="hidden" name="recordId" value={rec.id} />
              <SubmitButton className="btn-acc" icon="ti-send" style={{ background: "#16a34a", borderColor: "#16a34a" }} pendingText="Mengirim…">Kirim WA ke {cust?.phone ?? "—"}</SubmitButton>
            </form>
            <Link href={`/klinik/rawat-inap/${rec.id}`} className="btn-def" style={{ textDecoration: "none" }}>Nanti saja</Link>
          </div>
        </div>
      )}

      {/* Kartu pasien besar (gaya referensi) */}
      <div className="card" style={{ marginBottom: 14, padding: 20 }}>
        <div style={{ display: "flex", gap: 22, flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ width: 120, height: 120, borderRadius: 12, background: "var(--sf1)", border: ".5px solid var(--bd)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 }}>
            {pet?.photo_url
              /* eslint-disable-next-line @next/next/no-img-element */
              ? <img src={pet.photo_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              : <i className="ti ti-paw" style={{ fontSize: 48, color: "var(--td)" }} />}
          </div>
          <div style={{ flex: 1, minWidth: 260 }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: "var(--sb)", marginBottom: 10 }}>
              {pet?.name ?? "—"} <span style={{ fontWeight: 600, color: "var(--tm)", fontSize: 16 }}>({pet?.species ?? "—"})</span>
            </div>
            <PairRow label="Pemilik" value={cust?.name} />
            <PairRow label="Jenis" value={`${pet?.species ?? "—"}${pet?.breed ? ` / ${pet.breed}` : ""}`} />
            <PairRow label="Usia" value={age} />
            <PairRow label="Berat" value={pet?.weight != null ? `${pet.weight} kg` : null} />
          </div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <PairRow label="Tanggal Masuk" value={`${fmtDate(rec.admitted_at)} ${fmtT(admitDate.toISOString())}`} />
            <PairRow label="No. Rekam Medis" value={noRM} />
            <PairRow label="Dokter PIC" value={rec.doctor_name} />
            {panelUbahDokter.boleh && (
              <div style={{ margin: "2px 0 6px" }}>
                <UbahDokterPJ visitId={String(rec.visit_id)} dokterSekarang={rec.doctor_name ?? null} dokter={panelUbahDokter.dokter} />
              </div>
            )}
            <PairRow label="Tipe" value={STAY_TYPE_LABEL[stayType]} />
            {continuation.sourceVisit && (
              <div style={{ fontSize: 11.5, padding: "4px 0" }}>
                Lanjutan dari kunjungan rawat jalan yang sudah ditagih —{" "}
                <Link href={`/klinik/rekam-medis/${continuation.sourceVisit.id}`}>rekam medis asal</Link>
              </div>
            )}
            {rec.discharged_at && <PairRow label="Tanggal Keluar" value={`${fmtDate(rec.discharged_at)} ${fmtT(rec.discharged_at)}`} />}
            {/* Jumlah hari yang akan ditagih: pembulatan ke atas per 24 jam, dihitung
                dari jam masuk — bukan selisih tanggal. */}
            <PairRow
              label={active ? "Sudah menginap" : "Lama menginap"}
              value={`${hariRawatInap(rec.admitted_at, rec.discharged_at ?? new Date().toISOString())} hari`}
            />
          </div>
          <div style={{ width: 180, border: `1px solid ${box.bd}`, background: box.bg, borderRadius: 12, padding: 16, textAlign: "center", flexShrink: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--tm)", letterSpacing: ".05em", marginBottom: 10 }}>KONDISI</div>
            <div style={{ display: "inline-block", border: `1px solid ${box.bd}`, background: "#fff", borderRadius: 8, padding: "8px 20px", fontSize: 15, fontWeight: 700, color: box.fg }}>
              {CONDITION_LABEL[cond]}
            </div>
          </div>
        </div>
      </div>

      <PanelKandang papan={papanKandang} stayId={String(rec.id)} branchId={String(rec.branch_id)} tipe={stayType} aktif={active} kembali={`/klinik/rawat-inap/${rec.id}`} gagalSaatMasuk={kandangMasuk === "gagal"} />

      {/* Ubah kondisi — pengaman form Pulang Paksa tetap ditegakkan atomik di database. */}
      <div id="ubah-kondisi" className="card" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--sb)", letterSpacing: ".04em", marginBottom: 8 }}>
          <i className="ti ti-heart-rate-monitor" /> UBAH KONDISI PASIEN
        </div>
        {mauPulang && (
          <div className="p2ban" style={{ marginBottom: 10, background: "#eff6ff", border: ".5px solid #bfdbfe", color: "var(--posb)" }}>
            <span><i className="ti ti-door-exit" /> Pasien <b>belum</b> dipulangkan. &ldquo;Sembuh / Boleh Pulang&rdquo; sudah dipilihkan — ganti ke Pulang Paksa / RIP bila perlu, lalu tekan <b>Simpan Kondisi</b>.</span>
          </div>
        )}
        {cond !== "pulang_paksa" && <TransactionForm userId={draftUserId} scope={`inpatient-condition:${id}`} action={changeCondition} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <input type="hidden" name="recordId" value={rec.id} />
          <div>
            <label className="flab">Kondisi baru</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
              {(["stabil", "kritis", "sembuh", "rip", "pulang_paksa"] as const).map((s) => (
                // Warna gelap mengikuti pilihan yang sedang dicentang (CSS), bukan kondisi tersimpan:
                // dulu yang menyala selalu kondisi lama, jadi pilihan baru terlihat seperti belum dipilih.
                <label key={s} className={`back-btn kondisi-opsi${s === "rip" ? " kondisi-opsi-rip" : ""}`}>
                  <input type="radio" name="new_status" value={s} defaultChecked={s === pilihanAwal} style={{ marginRight: 5 }} />
                  {CONDITION_LABEL[s]}{s === cond && <span style={{ fontSize: 9.5, opacity: .75, marginLeft: 4 }}>(saat ini)</span>}
                </label>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <label className="flab">Catatan perubahan</label>
            <input className="fi" name="notes" placeholder="mis. respon terapi baik / henti jantung" />
          </div>
          <SubmitButton className="btn-acc" icon="ti-check" pendingText="Menyimpan…">Simpan Kondisi</SubmitButton>
        </TransactionForm>}
        {cond === "pulang_paksa" && <div style={{ fontSize: 12 }}>Status kepulangan sudah tercatat. Koreksi selanjutnya perlu proses terpisah.</div>}
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 7 }}>
          {active && "Pasien keluar dari daftar Sedang Dirawat setelah kondisi Sembuh / Pulang Paksa / RIP disimpan · "}
          Transisi ke RIP hanya oleh dokter{isDoctor ? "" : " (akun ini bukan dokter)"} · Pulang Paksa memerlukan form khusus yang ditandatangani setelah pasien masuk · jasa dan jumlah hari rawat inap dicatat manual di rekam medis, lalu ditagih lewat layar Tagihan rawat inap.
        </div>
        {!paksaConsentSigned && active && visit && paksaTemplateMissing && (
          <div className="p2ban" style={{ marginTop: 10, justifyContent: "space-between" }}>
            <span>
              Template form Pulang Paksa belum tersedia untuk cabang ini.
              {canManageTemplates ? " Buat dulu di Form persetujuan dengan jenis Pulang Paksa." : " Minta Owner/Admin membuatnya di menu Form persetujuan (jenis Pulang Paksa)."}
            </span>
            {canManageTemplates && <Link href="/klinik/persetujuan" className="btn-acc" style={{ padding: "4px 12px", textDecoration: "none" }}>Buat Template</Link>}
          </div>
        )}
        {!paksaConsentSigned && active && visit && !paksaTemplateMissing && (
          <div className="p2ban" style={{ marginTop: 10, justifyContent: "space-between" }}>
            <span>Untuk Pulang Paksa, buat dan tandatangani form khusus kategori Pulang Paksa lebih dulu.</span>
            <Link href={`/klinik/rekam-medis/${visit.id}#persetujuan-rawat-inap`} className="btn-acc" style={{ padding: "4px 12px", textDecoration: "none" }}>Buka Form</Link>
          </div>
        )}
        {cond === "sembuh" && visit && (
          <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d", marginTop: 10, justifyContent: "space-between" }}>
            <span><i className="ti ti-paw" /> Boleh pulang — lanjutkan ke tagihan rawat inap.</span>
            <Link href={`/klinik/pembayaran/${rec.visit_id}`} className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
              Tagih & terima uang <i className="ti ti-arrow-right" />
            </Link>
          </div>
        )}
        {cond === "rip" && visit && wa !== "review" && (
          <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginTop: 10, justifyContent: "space-between" }}>
            <span><i className="ti ti-heart-off" /> Pasien meninggal — biaya perawatan tetap tertagih.</span>
            <span style={{ display: "flex", gap: 6 }}>
              <Link href={`/klinik/rawat-inap/${rec.id}?wa=review`} className="btn-def" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
                <i className="ti ti-brand-whatsapp" /> Review WA Duka
              </Link>
              <Link href={`/klinik/pembayaran/${rec.visit_id}`} className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>
                Tagih & terima uang <i className="ti ti-arrow-right" />
              </Link>
            </span>
          </div>
        )}
        {cond === "pulang_paksa" && visit && (
          <div className="p2ban" style={{ marginTop: 10, justifyContent: "space-between" }}>
            <span>Pulang Paksa tercatat dengan form bertanda tangan; biaya rawat inap tetap masuk tagihan.</span>
            <Link href={`/klinik/pembayaran/${rec.visit_id}`} className="btn-acc" style={{ padding: "4px 12px", textDecoration: "none" }}>Tagih & terima uang</Link>
          </div>
        )}
      </div>

      <RiwayatObat rows={riwayatObat} />

      <HandoffPanel data={handoff} visitId={String(rec.visit_id)} admittedAt={String(rec.admitted_at)} recordId={String(rec.id)} active={!rec.discharged_at} stayedDays={hariRawatInap(rec.admitted_at, rec.discharged_at ?? new Date().toISOString())}/>

      <RacikanPasien recipes={racikanPasien} owner={me?.role === "OWNER"} />

      {success === "billables" && <div role="status" className="p2ban">Obat / BMHP tersimpan ke tagihan pasien. Laporan Visit dan protokol dosis tidak berubah.</div>}
      {/* Obat berprotokol dicatat terpisah dari laporan harian: satu protokol bisa
          berjalan beberapa hari dan diberikan beberapa kali sehari oleh orang berbeda. */}
      <div id="obat-khusus"><ObatKhusus recordId={id} aktif={active} userId={draftUserId} history={medicationHistory} /></div>

      {/* Laporan rawat inap harian — tabel utama (gaya referensi) */}
      <div className="crm-sec">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <i className="ti ti-clipboard-list" style={{ fontSize: 18, color: "var(--posb)" }} />
            <div style={{ fontSize: 13, fontWeight: 800, color: "var(--posb)", letterSpacing: ".02em" }}>LAPORAN RAWAT INAP HARIAN</div>
          </div>
          {active && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {papanKandang && stayType === "sakit" && (
                <Link href={`/klinik/rawat-inap/${rec.id}/cepat`} className="btn-acc" style={{ textDecoration: "none", background: "#16a34a" }}>
                  <i className="ti ti-hand-click" /> Catat cepat
                </Link>
              )}
              <Link href={`/klinik/rawat-inap/${rec.id}/catatan`} className="btn-acc" style={{ textDecoration: "none", background: "var(--posb)" }}>
                <i className="ti ti-plus" /> Tambah
              </Link>
            </div>
          )}
          {bolehKoreksi && (
            <Link href={`/klinik/rawat-inap/${rec.id}/koreksi`} className="btn-acc" style={{ textDecoration: "none", background: "#d97706" }}>
              <i className="ti ti-plus" /> Tambah koreksi visit
            </Link>
          )}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 720 }}>
            <thead><tr><th>Tanggal</th><th>Waktu</th><th>Kondisi Pasien</th><th>Tindakan</th><th>Keterangan</th><th>Dokter visit</th><th>Paramedis</th><th style={{ textAlign: "center" }}>Lihat / Edit</th></tr></thead>
            <tbody>
              {(logs ?? []).map((l, i) => (
                <tr key={i}>
                  <td style={{ fontSize: 11, whiteSpace: "nowrap" }}>{fmtDate(l.log_date ?? l.created_at)}</td>
                  <td style={{ fontSize: 11, color: "var(--tm)", whiteSpace: "nowrap" }}>{fmtT(l.created_at)}</td>
                  <td style={{ fontSize: 11.5 }}>
                    {l.condition_note}
                    {l.updated_at && <span className="bge o" style={{ marginLeft: 5, fontSize: 8 }} title="Catatan pernah dikoreksi">diedit</span>}
                  </td>
                  <td style={{ fontSize: 11.5 }}>{l.tindakan ?? "—"}</td>
                  <td style={{ fontSize: 11.5, color: "var(--tm)" }}>{l.keterangan ?? "—"}</td>
                  <td style={{ fontSize: 11, whiteSpace: "nowrap" }}>{l.doctor_name ?? "—"}</td>
                  <td style={{ fontSize: 11, whiteSpace: "nowrap" }}>{l.paramedic_name ?? "—"}</td>
                  <td style={{ textAlign: "center" }}>
                    <LogRowAction recordId={String(rec.id)} logId={String(l.id)} editable={active || bolehKoreksi} />
                  </td>
                </tr>
              ))}
              {(logs ?? []).length === 0 && (
                <tr><td colSpan={8} style={{ textAlign: "center", color: "var(--td)", padding: "18px 0", fontSize: 11 }}>Belum ada catatan harian.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="crm-sec">
        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--sb)", letterSpacing: ".04em", marginBottom: 8 }}>
          <i className="ti ti-history" /> LOG PERUBAHAN STATUS
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 420 }}>
            <thead><tr><th>Waktu</th><th>Dari</th><th>Ke</th><th>Oleh</th><th>Catatan</th></tr></thead>
            <tbody>
              {(statusLog ?? []).map((s, i) => {
                const by = one(s.profiles as Rel<{ full_name: string | null }>);
                return (
                  <tr key={i}>
                    <td style={{ fontSize: 10.5, color: "var(--tm)", whiteSpace: "nowrap" }}>{new Date(s.changed_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                    <td style={{ fontSize: 11 }}>{s.previous_status ?? "—"}</td>
                    <td><span className={`bge ${COND_BADGE[s.new_status] ?? "o"}`}>{s.new_status}</span></td>
                    <td style={{ fontSize: 10.5 }}>{by?.full_name ?? "—"}</td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{s.notes ?? "—"}</td>
                  </tr>
                );
              })}
              {(statusLog ?? []).length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}>Belum ada perubahan status.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function PairRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "120px 1fr", gap: 6, padding: "4px 0", fontSize: 12.5 }}>
      <span style={{ color: "var(--tm)" }}>{label}</span>
      <span style={{ color: "var(--tx)", fontWeight: 500 }}>: {value || "—"}</span>
    </div>
  );
}
