import { notFound, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { daftarDokter } from "@/lib/dokter";
import { adalahUuid, datetimeLokalWIB, tanggalPanjangWIB, tanggalSah, tanggalWIB } from "@/lib/pet-hotel";
import { PetHotelError, muatDetail } from "@/lib/pet-hotel-server";
import { kandangPerPasien } from "@/lib/kandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { InfoPasien } from "@/components/kandang/InfoPasien";
import { FormVisit } from "./FormVisit";

export default async function CatatVisitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tanggal?: string; slot?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let detail;
  try { detail = await muatDetail(supabase, id); } catch (e) {
    return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{e instanceof PetHotelError ? e.message : "Data tamu belum dapat dimuat."}</div>;
  }
  if (!detail) notFound();
  const hariIni = tanggalWIB(new Date());
  const tanggal = sp.tanggal && tanggalSah(sp.tanggal) ? sp.tanggal : hariIni;
  const slotNo = sp.slot && /^[1-6]$/.test(sp.slot) ? Number(sp.slot) : null;
  const aktif = detail.stay.stay_type === "pet_hotel" && !detail.stay.discharged_at;
  const slot = slotNo === null ? null : detail.slots.find((s) => s.tanggal === tanggal && s.slot === slotNo) ?? null;
  const [para, papanKandang] = await Promise.all([
    daftarDokter(supabase, { branchId: detail.stay.branch_id, role: "paramedic" }).catch(() => []),
    aktif ? muatPapanKandang(supabase, detail.stay.branch_id) : Promise.resolve(null),
  ]);
  const makan = detail.plan ? [detail.plan.makanan_dari === "klinik" ? "Makanan dari klinik" : "Makanan dari pemilik", detail.plan.merek, detail.plan.porsi, detail.plan.obat_rutin && `Obat rutin: ${detail.plan.obat_rutin}`].filter(Boolean).join(" · ") : null;
  const salah = slotNo !== null && !slot;
  const sudah = !!slot && slot.status !== "belum" && slot.status !== "terlewat";
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <BackLink href={`/klinik/pet-hotel/${id}`} className="back-btn"><i className="ti ti-arrow-left" /> {detail.stay.pet_name ?? "Tamu"}</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>CATAT VISIT</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{detail.stay.pet_name} · {tanggalPanjangWIB(tanggal)}{slot ? ` · feeding ${slot.jam}` : ""}</div>
        </div>
      </div>
      {sp.error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{sp.error}</div>}
      {!aktif && <div role="alert" className="p2ban" style={{ color: "#92400e" }}>Visit hanya bisa dicatat selama tamu Pet Hotel masih menginap.</div>}
      {aktif && salah && <div role="alert" className="p2ban" style={{ color: "#92400e" }}>Slot itu tidak ada pada jadwal tamu ini. Kembali ke tamu lalu pilih slot yang ada, atau catat visit lain.</div>}
      {aktif && sudah && <div role="status" className="p2ban" style={{ color: "#92400e" }}>Slot ini sudah dicatat ({slot!.status}). Untuk mengubahnya pakai &ldquo;Koreksi&rdquo; pada riwayat visit.</div>}
      {aktif && <InfoPasien kandang={kandangPerPasien(papanKandang).get(id)?.code ?? null} alergi={detail.plan?.alergi ?? null} makan={makan} />}
      {aktif && !salah && !sudah && (
        <FormVisit stayId={id} branchId={detail.stay.branch_id} requestKey={randomUUID()} tanggal={tanggal} slot={slot ? slot.slot : null} jamSlot={slot?.jam ?? null} paramedis={para}
          porsiBawaan={detail.plan?.porsi ?? ""} waktuAwal={tanggal === hariIni ? datetimeLokalWIB(new Date()) : `${tanggal}T12:00`} backHref={`/klinik/pet-hotel/${id}`} />
      )}
    </>
  );
}
