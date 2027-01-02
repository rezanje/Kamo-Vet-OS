import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { daftarDokter } from "@/lib/dokter";
import {
  BADGE_STATUS, LABEL_STATUS, adalahUuid, hariMenginap, jamWIB, kelompokPerHari, labelBab, labelBak, labelFrekuensi, labelJenis, labelKondisi, labelMakan, labelMinum,
  tanggalPanjangWIB, tanggalPendekWIB, tanggalWIB, JENIS_VISIT, OPSI_KONDISI_PH, OPSI_MAKAN_HABIS, type SesiDetail,
} from "@/lib/pet-hotel";
import { PetHotelError, muatDetail, tautanBerkas } from "@/lib/pet-hotel-server";
import { PanelKandang } from "@/components/kandang/PanelKandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { koreksiVisit, pindahKeSakit } from "../actions";
import { PetHotelGaya } from "../PetHotelGaya";

const SUKSES: Record<string, string> = {
  kandang: "Nomor kandang tersimpan.", "kandang-kosong": "Kandang dikosongkan.",
  checkin: "Check-in tersimpan.", visit: "Visit tercatat.", dilewati: "Slot ditandai dilewati.", koreksi: "Koreksi tersimpan (snapshot sebelum diubah tersimpan di riwayat perubahan).",
};

function BarisSesi({ s, stayId, aktif, paramedis, url }: { s: SesiDetail; stayId: string; aktif: boolean; paramedis: { id: string; nama: string }[]; url: Map<string, string> }) {
  const lewat = s.status === "dilewati";
  const media = s.media.filter((m) => !m.hidden);
  return (
    <li data-testid="baris-sesi" style={{ borderBottom: ".5px solid var(--bd)", padding: "8px 0", listStyle: "none" }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <b style={{ fontSize: 12.5 }}>{jamWIB(s.waktu)}</b>
        <span className={`bge ${lewat ? "o" : "g"}`}>{lewat ? "Dilewati" : labelJenis(s.jenis)}</span>
        {s.slot !== null && <span style={{ fontSize: 10.5, color: "var(--tm)" }}>jadwal {s.jam_rencana}</span>}
        {!lewat && s.kondisi && <span className={`bge ${s.kondisi === "baik" ? "g" : "r"}`}>{labelKondisi(s.kondisi)}</span>}
        <span style={{ fontSize: 10.5, color: "var(--tm)", marginLeft: "auto" }}>{s.paramedic_name ?? s.recorded_by_name ?? "—"}{s.revision > 1 ? ` · dikoreksi ${s.revision - 1}x` : ""}</span>
      </div>
      {!lewat && (
        <div style={{ fontSize: 11.5, marginTop: 3 }}>
          {s.porsi ? `Porsi ${s.porsi} · ` : ""}{s.makan_habis ? `Makan ${labelMakan(s.makan_habis).toLowerCase()}` : ""}{s.minum ? ` · Minum ${labelMinum(s.minum).toLowerCase()}` : ""}
          {s.bab ? ` · BAB ${labelBab(s.bab).toLowerCase()}` : ""}{s.bak ? ` · BAK ${labelBak(s.bak).toLowerCase()}` : ""}
        </div>
      )}
      {s.catatan && <div style={{ fontSize: 11.5, color: lewat ? "#92400e" : "var(--tm)", marginTop: 2 }}>{lewat ? "Alasan: " : ""}{s.catatan}</div>}
      {media.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          {media.map((m) => {
            const u = url.get(m.path);
            return u
              ? (m.type === "video"
                ? <video key={m.id} src={u} controls preload="metadata" style={{ width: 120, height: 90, borderRadius: 8, background: "#000" }} aria-label="Video visit" />
                // eslint-disable-next-line @next/next/no-img-element
                : <a key={m.id} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Foto visit" style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 8, border: ".5px solid var(--bd)" }} /></a>)
              : <span key={m.id} className="bge o">{m.type === "video" ? "Video" : "Foto"} (tautan belum tersedia)</span>;
          })}
        </div>
      )}
      {aktif && (
        <details style={{ marginTop: 6 }}>
          <summary style={{ fontSize: 11, color: "var(--posb)", cursor: "pointer" }}>Koreksi</summary>
          <form action={koreksiVisit} className="ph-form" style={{ display: "grid", gap: 6, marginTop: 6, maxWidth: 480 }}>
            <input type="hidden" name="stayId" value={stayId} /><input type="hidden" name="sesiId" value={s.id} /><input type="hidden" name="requestKey" value={randomUUID()} />
            {lewat ? (
              <label className="flab">Ternyata sudah dilakukan?<select className="fi" name="status" defaultValue="dilewati"><option value="dilewati">Tetap dilewati</option><option value="selesai">Ubah jadi selesai</option></select></label>
            ) : null}
            {!lewat && (
              <div className="ph-baris">
                <label className="flab">Jenis<select className="fi" name="jenis" defaultValue={s.jenis}>{JENIS_VISIT.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
                <label className="flab">Kondisi<select className="fi" name="kondisi" defaultValue={s.kondisi ?? ""}>{OPSI_KONDISI_PH.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
                <label className="flab">Makan<select className="fi" name="makan_habis" defaultValue={s.makan_habis ?? ""}><option value="">—</option>{OPSI_MAKAN_HABIS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
              </div>
            )}
            {lewat && (
              <label className="flab">Kondisi (jika diubah jadi selesai)<select className="fi" name="kondisi" defaultValue=""><option value="">—</option>{OPSI_KONDISI_PH.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
            )}
            <label className="flab">Paramedis<select className="fi" name="paramedic_id" defaultValue={s.paramedic_id ?? ""}><option value="">— tetap —</option>{paramedis.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select></label>
            <label className="flab">Catatan<textarea className="fi" name="catatan" rows={2} maxLength={1000} defaultValue={s.catatan ?? ""} /></label>
            <label className="flab">Alasan koreksi *<input className="fi" name="alasan" required minLength={3} maxLength={500} placeholder="mis. salah pilih kondisi" /></label>
            <button type="submit" className="btn-acc" style={{ justifySelf: "start", padding: "6px 14px", fontSize: 11.5 }}>Simpan koreksi</button>
          </form>
        </details>
      )}
    </li>
  );
}

export default async function PetHotelTamuPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ success?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let detail;
  try { detail = await muatDetail(supabase, id); } catch (e) {
    return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{e instanceof PetHotelError ? e.message : "Detail tamu belum dapat dimuat."}</div>;
  }
  if (!detail) notFound();
  const { stay, plan } = detail;
  const aktifPetHotel = stay.stay_type === "pet_hotel" && !stay.discharged_at;
  const dipindah = !!detail.eskalasi;
  const hariIni = tanggalWIB(new Date());
  const [para, url, { data: me }, papanKandang] = await Promise.all([
    daftarDokter(supabase, { branchId: stay.branch_id, role: "paramedic" }).catch(() => []),
    tautanBerkas(supabase, detail.sesi.flatMap((s) => s.media.filter((m) => !m.hidden).map((m) => m.path))),
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
    aktifPetHotel ? muatPapanKandang(supabase, stay.branch_id) : Promise.resolve(null),
  ]);
  const bolehPindah = aktifPetHotel && ["DOCTOR", "OWNER", "ADMIN", "ADMIN_UMUM"].includes(String(me?.role ?? ""));
  const slotHariIni = detail.slots.filter((s) => s.tanggal === hariIni);
  const kelompok = kelompokPerHari(detail.sesi).reverse();
  const hari = hariMenginap(stay.admitted_at, stay.discharged_at);
  const status = dipindah ? { teks: "Dipindah ke rawat inap sakit", kelas: "r" } : stay.discharged_at ? { teks: "Sudah pulang", kelas: "o" } : { teks: "Sedang menginap", kelas: "g" };
  const masuk = new Date(stay.admitted_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
        <BackLink href="/klinik/pet-hotel" className="back-btn"><i className="ti ti-arrow-left" /> Pet Hotel</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>{stay.pet_name ?? "—"} <span className={`bge ${status.kelas}`} style={{ verticalAlign: "middle" }}>{status.teks}</span></div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{stay.species ?? ""}{stay.breed ? ` / ${stay.breed}` : ""} · pemilik {stay.owner_name ?? "—"} · {stay.branch_name} · masuk {masuk} · hari ke-{hari}</div>
        </div>
      </div>
      {sp.success && SUKSES[sp.success] && <div role="status" className="p2ban" style={{ color: "#15803d" }}>{SUKSES[sp.success]}</div>}
      {sp.error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{sp.error}</div>}
      {dipindah && <div role="status" className="p2ban" style={{ color: "#92400e" }} data-testid="banner-dipindah">Tamu ini sudah dipindah ke rawat inap sakit ({detail.eskalasi?.alasan}). Riwayat Pet Hotel tetap tersimpan; catatan berikutnya lewat <Link href={`/klinik/rawat-inap/${stay.id}`}>Rawat inap</Link>.</div>}

      <PetHotelGaya />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {aktifPetHotel && <Link href={`/klinik/pet-hotel/${id}/visit`} className="btn-acc" style={{ textDecoration: "none", background: "var(--posb)", padding: "8px 14px", minHeight: 36 }}><i className="ti ti-clipboard-plus" /> Catat visit</Link>}
        <Link href={`/klinik/pet-hotel/${id}/galeri`} className="btn-def" style={{ textDecoration: "none", padding: "8px 14px", minHeight: 36 }}><i className="ti ti-photo" /> Galeri &amp; bagikan</Link>
        <Link href={`/klinik/pet-hotel/${id}/ringkasan`} className="btn-def" style={{ textDecoration: "none", padding: "8px 14px", minHeight: 36 }}><i className="ti ti-door-exit" /> Ringkasan &amp; check-out</Link>
        <Link href={`/klinik/pet-hotel/${id}/laporan`} className="btn-def" style={{ textDecoration: "none", padding: "8px 14px", minHeight: 36 }}><i className="ti ti-printer" /> Laporan Menginap</Link>
        <Link href={`/klinik/rawat-inap/${id}`} className="btn-def" style={{ textDecoration: "none", padding: "8px 14px", minHeight: 36 }}><i className="ti ti-bed" /> Rawat inap</Link>
      </div>

      <PanelKandang papan={papanKandang} stayId={id} branchId={stay.branch_id} tipe="pet_hotel" aktif={aktifPetHotel} kembali={`/klinik/pet-hotel/${id}`} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,340px),1fr))", gap: 12, marginBottom: 14 }}>
        <section className="card" style={{ padding: 14 }} data-testid="kartu-rencana">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <b style={{ fontSize: 13, color: "var(--posb)" }}>CHECK-IN</b>
            {aktifPetHotel && <Link href={`/klinik/pet-hotel/${id}/checkin`} className="btn-def" style={{ marginLeft: "auto", padding: "4px 10px", fontSize: 11, textDecoration: "none" }}>{plan ? "Ubah" : "Isi check-in"}</Link>}
          </div>
          {!plan ? <div style={{ fontSize: 12, color: "var(--tm)" }}>Belum ada check-in. Isi rencana makan, jam feeding, barang titipan, dan kontak darurat supaya jadwal feeding muncul di papan.</div> : (
            <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 12px", fontSize: 12, margin: 0 }}>
              <dt style={{ color: "var(--tm)" }}>Makanan</dt><dd style={{ margin: 0 }}>{plan.makanan_dari === "klinik" ? "Dari klinik" : "Dari pemilik"}{plan.merek ? ` · ${plan.merek}` : ""}{plan.porsi ? ` · ${plan.porsi}` : ""}</dd>
              <dt style={{ color: "var(--tm)" }}>Feeding</dt><dd style={{ margin: 0 }}>{labelFrekuensi(plan.feeding_jam)}</dd>
              <dt style={{ color: "var(--tm)" }}>Rencana keluar</dt><dd style={{ margin: 0 }}>{plan.rencana_keluar ? tanggalPendekWIB(plan.rencana_keluar) : "—"}</dd>
              <dt style={{ color: "var(--tm)" }}>Obat rutin</dt><dd style={{ margin: 0 }}>{plan.obat_rutin ?? "—"}</dd>
              <dt style={{ color: "var(--tm)" }}>Barang titipan</dt>
              <dd style={{ margin: 0 }}>{plan.barang_titipan.length ? plan.barang_titipan.map((b) => `${b.nama}${b.jumlah ? ` (${b.jumlah})` : ""}${b.catatan ? ` – ${b.catatan}` : ""}`).join("; ") : "—"}{plan.barang_catatan ? ` · ${plan.barang_catatan}` : ""}</dd>
              <dt style={{ color: "var(--tm)" }}>Kontak darurat</dt><dd style={{ margin: 0 }}>{plan.kontak_darurat_nama ?? "—"}{plan.kontak_darurat_hp ? ` · ${plan.kontak_darurat_hp}` : ""}</dd>
              <dt style={{ color: "var(--tm)" }}>Perilaku</dt><dd style={{ margin: 0 }}>{plan.perilaku ?? "—"}</dd>
              <dt style={{ color: "var(--tm)" }}>Alergi</dt><dd style={{ margin: 0, color: plan.alergi ? "#b91c1c" : undefined, fontWeight: plan.alergi ? 700 : undefined }}>{plan.alergi ?? "—"}</dd>
            </dl>
          )}
        </section>

        <section className="card" style={{ padding: 14 }} data-testid="kartu-jadwal">
          <b style={{ fontSize: 13, color: "var(--posb)" }}>JADWAL HARI INI</b>
          {slotHariIni.length === 0 ? <div style={{ fontSize: 12, color: "var(--tm)", marginTop: 8 }}>{plan ? "Tidak ada jadwal feeding hari ini." : "Belum ada jadwal (check-in belum diisi)."}</div> : (
            <ul style={{ margin: "8px 0 0", padding: 0 }}>
              {slotHariIni.map((s) => (
                <li key={s.slot} style={{ listStyle: "none", display: "flex", gap: 8, alignItems: "center", padding: "5px 0" }}>
                  <b style={{ width: 46 }}>{s.jam}</b>
                  <span className={`bge ${BADGE_STATUS[s.status]}`}>{LABEL_STATUS[s.status]}</span>
                  {aktifPetHotel && (s.status === "belum" || s.status === "terlewat") && <Link href={`/klinik/pet-hotel/${id}/visit?tanggal=${hariIni}&slot=${s.slot}`} style={{ marginLeft: "auto", fontSize: 11.5 }}>Catat</Link>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card" style={{ padding: 14, marginBottom: 14 }} data-testid="riwayat-visit">
        <b style={{ fontSize: 13, color: "var(--posb)" }}>RIWAYAT VISIT</b>
        {kelompok.length === 0 && <div style={{ fontSize: 12, color: "var(--tm)", marginTop: 8 }}>Belum ada visit yang dicatat.</div>}
        {kelompok.map((g) => (
          <div key={g.tanggal} style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--tm)" }}>{tanggalPanjangWIB(g.tanggal)}</div>
            <ul style={{ margin: 0, padding: 0 }}>{[...g.sesi].reverse().map((s) => <BarisSesi key={s.id} s={s} stayId={id} aktif={aktifPetHotel} paramedis={para} url={url} />)}</ul>
          </div>
        ))}
      </section>

      {detail.perubahan.length > 0 && (
        <section className="card" style={{ padding: 14, marginBottom: 14 }} data-testid="riwayat-perubahan">
          <b style={{ fontSize: 13, color: "var(--posb)" }}>RIWAYAT PERUBAHAN</b>
          <ul style={{ margin: "6px 0 0", padding: 0, fontSize: 11.5 }}>
            {detail.perubahan.map((p, i) => <li key={i} style={{ listStyle: "none", padding: "2px 0" }}>{new Date(p.edited_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} · {p.kind === "plan" ? "check-in" : "visit"} · {p.edited_by_name ?? "—"}: {p.alasan}</li>)}
          </ul>
        </section>
      )}

      {bolehPindah && (
        <details className="card" style={{ padding: 14, borderColor: "#fcd34d" }} data-testid="blok-eskalasi">
          <summary style={{ cursor: "pointer", fontWeight: 800, color: "#92400e", fontSize: 12.5 }}><i className="ti ti-stethoscope" /> Pindah ke rawat inap sakit</summary>
          <form action={pindahKeSakit} style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 520 }}>
            <p style={{ fontSize: 11.5, color: "var(--tm)", margin: 0 }}>Tamu tetap pada rawat inap yang sama: catatan harian, visit, dan foto tidak hilang. Jadwal feeding berhenti dan tamu pindah ke alur rawat inap sakit (visit dokter, obat, tagihan rawat inap). Tidak bisa dikembalikan.</p>
            <input type="hidden" name="stayId" value={id} /><input type="hidden" name="requestKey" value={randomUUID()} />
            <label className="flab">Alasan pindah *<textarea className="fi" name="alasan" required minLength={3} maxLength={500} rows={2} placeholder="mis. muntah berulang, demam 40°C" /></label>
            <button type="submit" className="btn-acc" style={{ justifySelf: "start", background: "#b45309", padding: "7px 14px" }}>Pindah ke rawat inap sakit</button>
          </form>
        </details>
      )}
    </>
  );
}
