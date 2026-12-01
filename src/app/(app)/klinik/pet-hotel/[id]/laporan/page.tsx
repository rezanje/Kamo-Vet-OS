import { notFound, redirect } from "next/navigation";
import { KopCabang } from "@/components/KopCabang";
import { printBranchHeading } from "@/components/print-branch-heading";
import { PrintButton } from "@/components/PrintButton";
import { BackLink } from "@/components/BackLink";
import { bacaIdentitasKop } from "@/lib/cabang-identitas-server";
import { createClient } from "@/lib/supabase/server";
import {
  adalahUuid, hariMenginap, jamWIB, kelompokPerHari, labelBab, labelBak, labelFrekuensi, labelJenis, labelKondisi, labelMakan, labelMinum, ringkasMenginap,
  tanggalPanjangWIB, tanggalPendekWIB, tanggalWIB,
} from "@/lib/pet-hotel";
import { PetHotelError, muatDetail, tautanBerkas } from "@/lib/pet-hotel-server";

const BATAS_FOTO_PER_HARI = 4;

// Laporan Menginap (A4) untuk pemilik: kop cabang bersama, rencana, log harian per hari, foto kecil. Tanpa nomor HP staf maupun pemilik.
export default async function LaporanMenginapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let detail;
  try { detail = await muatDetail(supabase, id); } catch (e) {
    return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{e instanceof PetHotelError ? e.message : "Laporan belum dapat dimuat."}</div>;
  }
  if (!detail) notFound();
  const { stay, plan } = detail;
  const kop = await bacaIdentitasKop(supabase, stay.branch_id);
  const kelompok = kelompokPerHari(detail.sesi);
  const fotoPerHari = new Map(kelompok.map((g) => [g.tanggal, g.sesi.flatMap((s) => s.media.filter((m) => !m.hidden && m.type === "foto")).slice(0, BATAS_FOTO_PER_HARI)]));
  const url = await tautanBerkas(supabase, [...fotoPerHari.values()].flat().map((m) => m.path));
  const r = ringkasMenginap(detail);
  const masuk = new Date(stay.admitted_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const pulang = stay.discharged_at ? new Date(stay.discharged_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : null;
  const dicetak = tanggalPanjangWIB(tanggalWIB(new Date()));

  return (
    <>
      <style>{`@media print { @page { size: A4; margin: 14mm; } }`}</style>
      <div className="no-print" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <BackLink href={`/klinik/pet-hotel/${id}/ringkasan`} className="back-btn"><i className="ti ti-arrow-left" /> Kembali</BackLink>
        <PrintButton label="Cetak Laporan Menginap" />
      </div>
      <div data-testid="laporan-menginap" style={{ maxWidth: 720, margin: "0 auto", background: "#fff", border: ".5px solid var(--bd)", borderRadius: 10, padding: "30px 34px", fontSize: 12, color: "#141413" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, borderBottom: "2px solid #16213e", paddingBottom: 14, marginBottom: 16 }}>
          <KopCabang nama={printBranchHeading({ name: stay.branch_name })} alamat={kop.alamat} telepon={kop.telepon} logoUrl={kop.logoUrl} ukuranNama={20} warnaNama="#141413" ukuranKontak={10} />
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: ".04em" }}>LAPORAN MENGINAP</div>
            <div style={{ fontSize: 10.5, color: "var(--tm)" }}>PET HOTEL</div>
            <div style={{ fontSize: 10.5, color: "var(--tm)" }}>Dicetak {dicetak}</div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 9.5, color: "var(--tm)", fontWeight: 700 }}>HEWAN</div>
            <div style={{ fontWeight: 800, fontSize: 14 }}>{stay.pet_name ?? "—"}</div>
            <div>{stay.species ?? ""}{stay.breed ? ` / ${stay.breed}` : ""}</div>
            <div style={{ marginTop: 6, fontSize: 9.5, color: "var(--tm)", fontWeight: 700 }}>PEMILIK</div>
            <div>{stay.owner_name ?? "—"}</div>
          </div>
          <div>
            <div style={{ fontSize: 9.5, color: "var(--tm)", fontWeight: 700 }}>MENGINAP</div>
            <div>Masuk: {masuk}</div>
            <div>Keluar: {pulang ?? (plan?.rencana_keluar ? `rencana ${tanggalPendekWIB(plan.rencana_keluar)}` : "belum")}</div>
            <div>Lama: {hariMenginap(stay.admitted_at, stay.discharged_at)} hari</div>
            {plan && <div style={{ marginTop: 6 }}><span style={{ fontSize: 9.5, color: "var(--tm)", fontWeight: 700 }}>MAKANAN</span><br />{plan.makanan_dari === "klinik" ? "Dari klinik" : "Dari pemilik"}{plan.merek ? ` · ${plan.merek}` : ""}{plan.porsi ? ` · ${plan.porsi}` : ""} · {labelFrekuensi(plan.feeding_jam)}</div>}
          </div>
        </div>

        {plan && (plan.barang_titipan.length > 0 || plan.alergi || plan.obat_rutin) && (
          <div style={{ marginBottom: 14, fontSize: 11.5 }}>
            {plan.barang_titipan.length > 0 && <div><b>Barang titipan:</b> {plan.barang_titipan.map((b) => `${b.nama}${b.jumlah ? ` (${b.jumlah})` : ""}`).join(", ")}</div>}
            {plan.obat_rutin && <div><b>Obat rutin:</b> {plan.obat_rutin}</div>}
            {plan.alergi && <div><b>Alergi:</b> {plan.alergi}</div>}
          </div>
        )}

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", padding: "8px 10px", background: "#f8f8f6", borderRadius: 8, marginBottom: 14, fontSize: 11.5 }} data-testid="ringkas-cetak">
          <span><b>{r.sesiSelesai}</b> visit tercatat</span>
          <span><b>{r.foto}</b> foto{r.video ? `, ${r.video} video` : ""}</span>
          <span>Kondisi terakhir: <b>{r.kondisiTerakhir ? labelKondisi(r.kondisiTerakhir) : "—"}</b></span>
        </div>

        <div style={{ fontWeight: 800, fontSize: 12.5, marginBottom: 6 }}>Catatan harian</div>
        {kelompok.length === 0 && <div data-testid="laporan-kosong" style={{ color: "var(--tm)", padding: "8px 0" }}>Belum ada visit yang dicatat selama menginap.</div>}
        {kelompok.map((g) => (
          <div key={g.tanggal} style={{ marginBottom: 12, breakInside: "avoid" }}>
            <div style={{ fontWeight: 800, background: "#eef2f7", padding: "3px 8px", borderRadius: 5, fontSize: 11.5 }}>{tanggalPanjangWIB(g.tanggal)}</div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead><tr style={{ textAlign: "left", color: "var(--tm)" }}><th style={{ width: 44, padding: "3px 4px" }}>Jam</th><th style={{ width: 76 }}>Visit</th><th>Keterangan</th><th style={{ width: 86 }}>Petugas</th></tr></thead>
              <tbody>
                {g.sesi.map((s) => (
                  <tr key={s.id} style={{ borderTop: ".5px solid #ddd", verticalAlign: "top" }}>
                    <td style={{ padding: "3px 4px" }}>{jamWIB(s.waktu)}</td>
                    <td>{s.status === "dilewati" ? "Dilewati" : labelJenis(s.jenis)}</td>
                    <td>
                      {s.status === "dilewati" ? `Tidak dilakukan: ${s.catatan ?? ""}` : (
                        <>
                          {[s.porsi ? `porsi ${s.porsi}` : null, s.makan_habis ? `makan ${labelMakan(s.makan_habis).toLowerCase()}` : null, s.minum ? `minum ${labelMinum(s.minum).toLowerCase()}` : null,
                            s.bab ? `BAB ${labelBab(s.bab).toLowerCase()}` : null, s.bak ? `BAK ${labelBak(s.bak).toLowerCase()}` : null, s.kondisi ? `kondisi ${labelKondisi(s.kondisi).toLowerCase()}` : null].filter(Boolean).join(" · ")}
                          {s.catatan ? <div style={{ color: "#444" }}>{s.catatan}</div> : null}
                        </>
                      )}
                    </td>
                    <td>{s.paramedic_name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(fotoPerHari.get(g.tanggal) ?? []).length > 0 && (
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                {(fotoPerHari.get(g.tanggal) ?? []).map((m) => url.get(m.path)
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img key={m.id} src={url.get(m.path)} alt="Foto menginap" style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 6 }} />
                  : null)}
              </div>
            )}
          </div>
        ))}
        <div style={{ marginTop: 18, borderTop: ".5px solid #ccc", paddingTop: 8, fontSize: 10, color: "var(--tm)" }}>
          Terima kasih sudah mempercayakan {stay.pet_name ?? "hewan kesayangan Anda"} kepada {printBranchHeading({ name: stay.branch_name })}. Laporan ini bukan bukti pembayaran.
        </div>
      </div>
    </>
  );
}
