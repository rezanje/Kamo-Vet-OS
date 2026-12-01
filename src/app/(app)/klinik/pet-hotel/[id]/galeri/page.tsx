import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { adalahUuid, jamWIB, kelompokPerHari, tanggalPanjangWIB } from "@/lib/pet-hotel";
import { PetHotelError, muatDetail, tautanBerkas } from "@/lib/pet-hotel-server";
import { sembunyikanMedia } from "../../actions";
import { PanelBagi, type ItemGaleri } from "./PanelBagi";

const SUKSES: Record<string, string> = { sembunyi: "Foto/video disembunyikan (berkas tetap tersimpan)." };

// Galeri dokumentasi per tamu: kronologis per hari. Berkas privat, dibaca lewat tautan bertanda tangan 1 jam.
export default async function GaleriPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ success?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let detail;
  try { detail = await muatDetail(supabase, id); } catch (e) {
    return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{e instanceof PetHotelError ? e.message : "Galeri belum dapat dimuat."}</div>;
  }
  if (!detail) notFound();
  const kelompok = kelompokPerHari(detail.sesi).map((g) => ({ tanggal: g.tanggal, sesi: g.sesi.filter((s) => s.media.some((m) => !m.hidden)) })).filter((g) => g.sesi.length);
  const url = await tautanBerkas(supabase, kelompok.flatMap((g) => g.sesi.flatMap((s) => s.media.filter((m) => !m.hidden).map((m) => m.path))));
  const jumlah = kelompok.reduce((n, g) => n + g.sesi.reduce((k, s) => k + s.media.filter((m) => !m.hidden).length, 0), 0);
  const aktif = detail.stay.stay_type === "pet_hotel" && !detail.stay.discharged_at;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <BackLink href={`/klinik/pet-hotel/${id}`} className="back-btn"><i className="ti ti-arrow-left" /> {detail.stay.pet_name ?? "Tamu"}</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>GALERI DOKUMENTASI</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{detail.stay.pet_name} · {jumlah} foto/video · hanya dilihat staf; dibagikan ke pemilik lewat tautan privat berumur pendek</div>
        </div>
      </div>
      {sp.success && SUKSES[sp.success] && <div role="status" className="p2ban" style={{ color: "#15803d" }}>{SUKSES[sp.success]}</div>}
      {sp.error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{sp.error}</div>}
      {kelompok.length === 0 && (
        <div data-testid="galeri-kosong" className="card" style={{ padding: 20, textAlign: "center", color: "var(--td)", fontSize: 12 }}>
          Belum ada foto atau video. Lampirkan saat mencatat visit.
        </div>
      )}
      {kelompok.map((g) => {
        const item: ItemGaleri[] = g.sesi.flatMap((s) => s.media.filter((m) => !m.hidden).map((m) => ({
          id: m.id, type: m.type, url: url.get(m.path) ?? null, tanggal: g.tanggal, jam: jamWIB(s.waktu), catatan: s.catatan,
        })));
        return (
          <section key={g.tanggal} className="card" style={{ padding: 14, marginBottom: 12 }} data-testid="galeri-hari">
            <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 8 }}>{tanggalPanjangWIB(g.tanggal)}</div>
            <PanelBagi stayId={id} item={item} bolehBagi />
            {aktif && (
              <details style={{ marginTop: 10 }}>
                <summary style={{ fontSize: 11, color: "var(--tm)", cursor: "pointer" }}>Sembunyikan foto/video</summary>
                <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                  {item.map((x) => (
                    <form key={x.id} action={sembunyikanMedia} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 11 }}>
                      <input type="hidden" name="stayId" value={id} /><input type="hidden" name="mediaId" value={x.id} />
                      <span style={{ minWidth: 90 }}>{x.type === "video" ? "Video" : "Foto"} {x.jam}</span>
                      <input className="fi" name="alasan" required minLength={3} maxLength={500} placeholder="alasan (mis. buram)" style={{ flex: 1, minWidth: 140, fontSize: 11 }} aria-label={`Alasan menyembunyikan ${x.type} ${x.jam}`} />
                      <button type="submit" className="btn-def" style={{ padding: "4px 10px", fontSize: 11 }}>Sembunyikan</button>
                    </form>
                  ))}
                </div>
              </details>
            )}
          </section>
        );
      })}
      {detail.bagi.length > 0 && (
        <section className="card" style={{ padding: 14 }} data-testid="riwayat-bagi">
          <b style={{ fontSize: 12.5, color: "var(--posb)" }}>RIWAYAT PEMBAGIAN KE PEMILIK</b>
          <ul style={{ margin: "6px 0 0", padding: 0, fontSize: 11.5 }}>
            {detail.bagi.map((b) => <li key={b.id} style={{ listStyle: "none", padding: "2px 0" }}>{new Date(b.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} · {b.created_by_name ?? "—"} · {b.media_ids.length} berkas · berlaku {b.hari} hari</li>)}
          </ul>
        </section>
      )}
    </>
  );
}
