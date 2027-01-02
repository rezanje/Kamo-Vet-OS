import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { BackLink } from "@/components/BackLink";
import { InfoPasien } from "@/components/kandang/InfoPasien";
import { SubmitButton } from "@/components/SubmitButton";
import { allowedBranchIds, canUseBranch } from "@/lib/branch-access";
import { daftarDokter } from "@/lib/dokter";
import { kandangPerPasien } from "@/lib/kandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { adalahUuid, jamWIB, tanggalWIB } from "@/lib/pet-hotel";
import { createClient } from "@/lib/supabase/server";
import { simpanCatatanMakan } from "../../kandang/actions";
import { FormCepat } from "./FormCepat";

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? r[0] ?? null : r);
type Hewan = { name: string; species: string | null; alergi: string | null; kondisi_khusus: string | null };

// Catat cepat pemantauan ranap: satu halaman, tombol sekali ketuk. Laporan harian dokter tetap di halaman catatan.
export default async function CatatCepatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; success?: string }> }) {
  const { id } = await params;
  const { error, success } = await searchParams;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const [cabang, { data: rec, error: gagalBaca }] = await Promise.all([
    allowedBranchIds(supabase, user.id),
    supabase.from("inpatient_records")
      .select("id, branch_id, stay_type, discharged_at, treatment_plan, doctor_name, catatan_makan, visits(pets(name, species, alergi, kondisi_khusus), customers(name))").eq("id", id).maybeSingle(),
  ]);
  if (gagalBaca) return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>Catat cepat belum aktif atau belum dapat dimuat. Pakai <Link href={`/klinik/rawat-inap/${id}/catatan`}>laporan harian</Link> dulu.</div>;
  if (!rec || !canUseBranch(cabang, String(rec.branch_id))) notFound();
  if (rec.stay_type === "pet_hotel") redirect(rec.discharged_at ? `/klinik/pet-hotel/${id}` : `/klinik/pet-hotel/${id}/visit`);
  const visit = one(rec.visits as unknown as Rel<{ pets: Rel<Hewan>; customers: Rel<{ name: string }> }>);
  const pet = one(visit?.pets ?? null);
  const pemilik = one(visit?.customers ?? null);
  const aktif = !rec.discharged_at;
  const hariIni = tanggalWIB(new Date());
  const [papan, paramedis, { data: catatan, error: gagalCatatan }] = await Promise.all([
    muatPapanKandang(supabase, String(rec.branch_id)),
    aktif ? daftarDokter(supabase, { branchId: String(rec.branch_id), role: "paramedic" }).catch(() => null) : Promise.resolve([]),
    supabase.from("inpatient_daily_logs").select("id, condition_note, keterangan, foto_url, paramedic_name, created_at")
      .eq("inpatient_record_id", id).eq("log_date", hariIni).not("catat_cepat", "is", null).order("created_at", { ascending: false }),
  ]);
  return (
    <div style={{ maxWidth: 720 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <BackLink href="/klinik/rawat-inap" className="back-btn"><i className="ti ti-arrow-left" /> Rawat inap</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>{pet?.name ?? "Pasien"}</div>
          <div style={{ fontSize: 12, color: "var(--tm)" }}>{[pet?.species, pemilik && `pemilik ${pemilik.name}`, rec.doctor_name].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      {error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{error}</div>}
      {success === "makan" && <div role="status" className="p2ban" style={{ color: "#15803d" }}>Catatan makan tersimpan.</div>}
      <InfoPasien kandang={kandangPerPasien(papan).get(id)?.code ?? null} alergi={pet?.alergi?.trim() || null} khusus={pet?.kondisi_khusus?.trim() || null} makan={rec.catatan_makan} />
      {aktif && (
        <details style={{ marginBottom: 14 }}>
          <summary style={{ fontSize: 12.5, color: "var(--posb)", cursor: "pointer" }}>{rec.catatan_makan ? "Ubah catatan makan" : "Tambah catatan makan"}</summary>
          <form action={simpanCatatanMakan} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginTop: 6 }}>
            <input type="hidden" name="stayId" value={id} />
            <label className="flab" style={{ flex: "1 1 220px" }}>Catatan makan untuk semua petugas<input className="fi" name="catatan_makan" maxLength={500} defaultValue={rec.catatan_makan ?? ""} placeholder="mis. makanan basah saja, 3x sehari" /></label>
            <SubmitButton className="btn-def" pendingText="Menyimpan…">Simpan</SubmitButton>
          </form>
        </details>
      )}
      {!aktif && <div role="status" className="p2ban" style={{ color: "#92400e" }}>Pasien sudah pulang, jadi catatan baru ditutup.</div>}
      {aktif && paramedis === null && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>Daftar paramedis belum dapat dimuat. Muat ulang halaman.</div>}
      {aktif && paramedis && <FormCepat stayId={id} userId={user.id} tanggal={hariIni} kunciAwal={randomUUID()} paramedis={paramedis.map((p) => ({ id: p.id, nama: p.nama }))} />}

      <section style={{ marginTop: 20 }} data-testid="catatan-hari-ini">
        <h2 style={{ fontSize: 14, fontWeight: 800, color: "var(--sb)", margin: "0 0 4px" }}>Catatan hari ini</h2>
        {gagalCatatan && <p style={{ fontSize: 12, color: "#b91c1c" }}>Catatan hari ini belum dapat dimuat.</p>}
        {!gagalCatatan && !catatan?.length && <p style={{ fontSize: 12.5, color: "var(--tm)" }}>Belum ada catatan cepat hari ini.</p>}
        <ul style={{ margin: 0, padding: 0 }}>
          {(catatan ?? []).map((c) => (
            <li key={c.id} style={{ listStyle: "none", display: "flex", gap: 12, padding: "9px 0", borderBottom: ".5px solid var(--bd)", fontSize: 13 }}>
              <b style={{ width: 44, flexShrink: 0 }}>{jamWIB(c.created_at)}</b>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div>{c.condition_note}</div>
                {c.keterangan && <div style={{ color: "var(--tm)", overflowWrap: "anywhere" }}>{c.keterangan}</div>}
                {c.foto_url && <a href={c.foto_url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Lihat foto</a>}
              </div>
              <span style={{ fontSize: 11.5, color: "var(--tm)" }}>{c.paramedic_name ?? ""}</span>
            </li>
          ))}
        </ul>
        <p style={{ fontSize: 12, marginTop: 12 }}><Link href={`/klinik/rawat-inap/${id}`}>Lihat semua catatan &amp; detail pasien</Link></p>
      </section>
    </div>
  );
}
