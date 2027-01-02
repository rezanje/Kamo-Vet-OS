import { notFound, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { adalahUuid, tanggalWIB } from "@/lib/pet-hotel";
import { PetHotelError, muatDetail } from "@/lib/pet-hotel-server";
import { FormCheckin } from "./FormCheckin";

export default async function CheckinPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; kandang?: string }> }) {
  const { id } = await params;
  const { error, kandang } = await searchParams;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let detail;
  try { detail = await muatDetail(supabase, id); } catch (e) {
    return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{e instanceof PetHotelError ? e.message : "Data tamu belum dapat dimuat."}</div>;
  }
  if (!detail) notFound();
  const aktif = detail.stay.stay_type === "pet_hotel" && !detail.stay.discharged_at;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <BackLink href={`/klinik/pet-hotel/${id}`} className="back-btn"><i className="ti ti-arrow-left" /> {detail.stay.pet_name ?? "Tamu"}</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>CHECK-IN PET HOTEL</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{detail.stay.pet_name} · pemilik {detail.stay.owner_name ?? "—"} · {detail.stay.branch_name}</div>
        </div>
      </div>
      {error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{error}</div>}
      {kandang === "gagal" && <div role="alert" className="p2ban" style={{ color: "#92400e" }}>Tamu sudah masuk, tapi kandangnya belum terpasang karena keburu dipakai. Isi check-in dulu, lalu pilih kandang lagi di halaman tamu.</div>}
      {!aktif
        ? <div role="alert" className="p2ban" style={{ color: "#92400e" }}>Check-in hanya bisa diisi atau diubah selama tamu Pet Hotel masih menginap.</div>
        : <FormCheckin stayId={id} requestKey={randomUUID()} rencana={detail.plan} tglMasuk={detail.plan?.tgl_masuk ?? tanggalWIB(detail.stay.admitted_at)} backHref={`/klinik/pet-hotel/${id}`} />}
    </>
  );
}
