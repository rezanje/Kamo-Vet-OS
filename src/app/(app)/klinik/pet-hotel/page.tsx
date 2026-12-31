import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { availableOperationalBranches } from "@/lib/operational-branch";
import { branchDisplayName } from "@/lib/branch-display";
import {
  BADGE_STATUS, LABEL_STATUS, adaTerlewat, jamWIB, labelFrekuensi, tanggalPendekWIB, tanggalSah, tanggalWIB, urutkanTamuPapan, type Laporan, type Papan,
} from "@/lib/pet-hotel";
import { cabangPunyaKandang, kandangPerPasien } from "@/lib/kandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { PetHotelError, muatLaporan, muatPapan, rentangLaporan } from "@/lib/pet-hotel-server";

const SUKSES: Record<string, string> = { checkin: "Check-in tersimpan.", visit: "Visit tercatat.", dilewati: "Slot ditandai dilewati.", koreksi: "Koreksi tersimpan.", sembuh: "Tersimpan." };
const adalahUuid = (v: string | undefined) => !!v && /^[0-9a-f-]{36}$/i.test(v);

// Papan Pet Hotel: tugas feeding hari ini per cabang (Belum / Selesai / Dilewati / Terlewat), kepatuhan, hunian. Gaya sama dengan Status Rawat Inap.
export default async function PetHotelPage({ searchParams }: { searchParams: Promise<{ cabang?: string; tanggal?: string; dari?: string; sampai?: string; success?: string; error?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const hariIni = tanggalWIB(new Date());
  const tanggal = sp.tanggal && tanggalSah(sp.tanggal) ? sp.tanggal : hariIni;
  const cabang = adalahUuid(sp.cabang) ? sp.cabang! : "";
  const rentang = rentangLaporan(sp.dari, sp.sampai, hariIni);

  const [cabangBoleh, { data: katalog }, papanKandang] = await Promise.all([
    availableOperationalBranches(supabase, user.id, "klinik"),
    supabase.from("branches").select("code,name,type").eq("is_active", true),
    muatPapanKandang(supabase, cabang || null),
  ]);
  const kandangDari = kandangPerPasien(papanKandang);

  let papan: Papan | null = null;
  let laporan: Laporan | null = null;
  let galat: string | null = null;
  try {
    [papan, laporan] = await Promise.all([muatPapan(supabase, { cabang, tanggal }), muatLaporan(supabase, rentang.dari, rentang.sampai, cabang)]);
  } catch (e) {
    galat = e instanceof PetHotelError ? e.message : "Papan Pet Hotel belum dapat dimuat. Muat ulang halaman.";
  }
  const tamu = papan ? urutkanTamuPapan(papan.tamu) : [];
  const r = papan?.ringkas;
  const qs = (extra: Record<string, string>) => new URLSearchParams({ ...(cabang ? { cabang } : {}), tanggal, dari: rentang.dari, sampai: rentang.sampai, ...extra }).toString();
  const unduh = `/klinik/pet-hotel/unduh?${qs({})}`;
  const adalahHariIni = tanggal === hariIni;

  return (
    <>
      <div style={{ marginBottom: 4 }}><Link href="/klinik" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link></div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: "#fffbeb", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className="ti ti-paw" style={{ fontSize: 22, color: "#d97706" }} />
        </div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>PET HOTEL</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>Jadwal feeding, catat visit, dan dokumentasi tamu menginap. Masuk lewat Rekam Medis, Masukkan Rawat Inap, tipe Pet hotel.</div>
        </div>
        {papanKandang && <Link href={`/klinik/rawat-inap/kandang${cabang ? `?cabang=${cabang}` : ""}`} className="btn-def" style={{ marginLeft: "auto", padding: "7px 14px", fontSize: 11.5, textDecoration: "none" }}><i className="ti ti-layout-grid" /> Kandang</Link>}
        <form method="GET" style={{ marginLeft: papanKandang ? 0 : "auto", display: "flex", gap: 6, alignItems: "flex-end", flexWrap: "wrap" }}>
          <input type="hidden" name="dari" value={rentang.dari} /><input type="hidden" name="sampai" value={rentang.sampai} />
          <div>
            <label className="flab" htmlFor="ph-cabang" style={{ fontSize: 10 }}>Cabang</label>
            <select id="ph-cabang" className="fi" name="cabang" defaultValue={cabang} style={{ width: "min(100%, 220px)", fontSize: 11.5 }}>
              <option value="">Semua cabang</option>
              {cabangBoleh.map((b) => <option key={b.id} value={b.id}>{branchDisplayName(b, katalog ?? [])}</option>)}
            </select>
          </div>
          <div>
            <label className="flab" htmlFor="ph-tanggal" style={{ fontSize: 10 }}>Tanggal</label>
            <input id="ph-tanggal" className="fi" type="date" name="tanggal" defaultValue={tanggal} style={{ fontSize: 11.5 }} />
          </div>
          <button type="submit" className="btn-acc" style={{ padding: "7px 14px", fontSize: 11.5, background: "var(--posb)" }}><i className="ti ti-refresh" /> Tampilkan</button>
        </form>
      </div>

      {sp.success && SUKSES[sp.success] && <div role="status" className="p2ban" style={{ color: "#15803d" }}>{SUKSES[sp.success]}</div>}
      {sp.error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{sp.error}</div>}
      {galat && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{galat}</div>}

      {r && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 14 }} data-testid="ringkas-papan">
          {([
            { label: "TAMU", val: r.tamu, warna: "var(--posb)", bg: "#eff6ff", ikon: "ti-paw" },
            { label: "TUGAS FEEDING", val: r.slot_total, warna: "#d97706", bg: "#fffbeb", ikon: "ti-bowl" },
            { label: "SELESAI", val: r.selesai, warna: "#16a34a", bg: "#e8f5ee", ikon: "ti-circle-check" },
            { label: "TERLEWAT", val: r.terlewat, warna: "#b91c1c", bg: "#fef2f2", ikon: "ti-alert-circle" },
            { label: "KEPATUHAN", val: r.kepatuhan_pct === null ? "—" : `${r.kepatuhan_pct}%`, warna: "#7c3aed", bg: "#f3f0ff", ikon: "ti-percentage" },
          ] as const).map((c) => (
            <div key={c.label} className="card" style={{ padding: 12, display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ width: 38, height: 38, borderRadius: 10, background: c.bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <i className={`ti ${c.ikon}`} style={{ color: c.warna, fontSize: 19 }} />
              </div>
              <div><div style={{ fontSize: 9.5, color: c.warna, fontWeight: 700 }}>{c.label}</div><div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1 }}>{c.val}</div></div>
            </div>
          ))}
        </div>
      )}
      {r && r.terlewat > 0 && adalahHariIni && (
        <section data-testid="terlewat-banner" className="p2ban" style={{ display: "block", marginBottom: 14, background: "#fef2f2", border: ".5px solid #fca5a5", color: "#991b1b" }}>
          <i className="ti ti-clock-exclamation" /> <b>{r.terlewat} feeding terlewat</b> (lebih dari {papan?.terlewat_menit} menit dari jadwal dan belum dicatat). Ketuk jamnya di bawah untuk mencatat atau tandai dilewati dengan alasan.
        </section>
      )}

      <div className="crm-sec" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <i className="ti ti-list-check" style={{ fontSize: 18, color: "var(--posb)" }} />
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--posb)", letterSpacing: ".02em" }}>TUGAS {adalahHariIni ? "HARI INI" : tanggalPendekWIB(tanggal).toUpperCase()}</div>
        </div>
        {!galat && tamu.length === 0 && (
          <div data-testid="papan-kosong" style={{ textAlign: "center", color: "var(--td)", padding: "22px 0", fontSize: 12 }}>
            Belum ada tamu Pet Hotel pada tanggal ini. Masukkan tamu lewat Rekam Medis &rarr; Masukkan Rawat Inap &rarr; tipe &ldquo;Pet hotel (sehat)&rdquo;.
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(100%,310px),1fr))", gap: 12 }}>
          {tamu.map((t) => {
            const telat = adaTerlewat(t);
            return (
              <article key={t.stay_id} className="card" data-testid="kartu-tamu" data-terlewat={telat ? "1" : "0"}
                style={{ padding: 12, border: telat ? "1px solid #fca5a5" : undefined, background: telat ? "#fffafa" : undefined }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <Link href={`/klinik/pet-hotel/${t.stay_id}`} style={{ fontWeight: 800, color: "var(--posb)", fontSize: 14 }}>{t.pet_name ?? "—"}</Link>
                    <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{t.species ?? ""} · {t.owner_name ?? "—"} · {t.branch_name}</div>
                  </div>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {!t.discharged_at && kandangDari.has(t.stay_id) && <span className="bge b" style={{ fontWeight: 700 }}>Kandang {kandangDari.get(t.stay_id)!.code}</span>}
                    {!t.discharged_at && !kandangDari.has(t.stay_id) && cabangPunyaKandang(papanKandang, t.branch_id) && <Link href={`/klinik/pet-hotel/${t.stay_id}#kandang`} className="bge o" style={{ textDecoration: "none" }}>Belum pilih kandang</Link>}
                    {t.alergi_ada && <span className="bge r" title="Ada catatan alergi di check-in">Alergi</span>}
                    {t.discharged_at && <span className="bge o">Sudah pulang</span>}
                  </div>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--tm)", margin: "6px 0" }}>
                  {t.ada_rencana ? <>Makanan {t.makanan_dari === "klinik" ? "dari klinik" : "dari pemilik"}{t.merek ? ` · ${t.merek}` : ""}{t.porsi ? ` · ${t.porsi}` : ""}<br />{labelFrekuensi(t.feeding_jam)}</>
                    : <>Belum ada check-in. <Link href={`/klinik/pet-hotel/${t.stay_id}/checkin`}>Isi check-in Pet Hotel</Link></>}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {t.slots.map((s) => {
                    const label = `${s.jam} ${LABEL_STATUS[s.status]}`;
                    const aksi = (s.status === "belum" || s.status === "terlewat") && !t.discharged_at;
                    const gaya = { padding: "5px 9px", fontSize: 11, borderRadius: 8, textDecoration: "none", minHeight: 30, display: "inline-flex", alignItems: "center", gap: 4 } as const;
                    return aksi
                      ? <Link key={s.slot} data-testid="slot" data-status={s.status} className={`bge ${BADGE_STATUS[s.status]}`} style={gaya}
                          href={`/klinik/pet-hotel/${t.stay_id}/visit?tanggal=${tanggal}&slot=${s.slot}`}>{label}</Link>
                      : <span key={s.slot} data-testid="slot" data-status={s.status} className={`bge ${BADGE_STATUS[s.status]}`} style={gaya}>
                          {label}{s.status === "selesai" && s.waktu ? ` (${jamWIB(s.waktu)})` : ""}</span>;
                  })}
                  {t.slots.length === 0 && t.ada_rencana && <span style={{ fontSize: 11, color: "var(--tm)" }}>Tidak ada jadwal feeding pada tanggal ini</span>}
                </div>
                <div style={{ display: "flex", gap: 6, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
                  {!t.discharged_at && <Link href={`/klinik/pet-hotel/${t.stay_id}/visit?tanggal=${tanggal}`} className="btn-acc" style={{ padding: "6px 12px", fontSize: 11, textDecoration: "none", background: "var(--posb)", minHeight: 32 }}><i className="ti ti-clipboard-plus" /> Catat visit</Link>}
                  <Link href={`/klinik/pet-hotel/${t.stay_id}/galeri`} className="btn-def" style={{ padding: "6px 12px", fontSize: 11, textDecoration: "none", minHeight: 32 }}><i className="ti ti-photo" /> Galeri{t.foto ? ` (${t.foto})` : ""}</Link>
                  <Link href={`/klinik/pet-hotel/${t.stay_id}`} className="btn-def" style={{ padding: "6px 12px", fontSize: 11, textDecoration: "none", minHeight: 32 }}>Detail</Link>
                  {t.sesi_tambahan > 0 && <span style={{ fontSize: 10.5, color: "var(--tm)" }}>+{t.sesi_tambahan} visit lain</span>}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      <div className="crm-sec">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
          <i className="ti ti-chart-bar" style={{ fontSize: 18, color: "var(--posb)" }} />
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--posb)", letterSpacing: ".02em" }}>LAPORAN</div>
          <form method="GET" style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "flex-end", flexWrap: "wrap" }}>
            <input type="hidden" name="cabang" value={cabang} /><input type="hidden" name="tanggal" value={tanggal} />
            <div><label className="flab" htmlFor="ph-dari" style={{ fontSize: 10 }}>Dari</label><input id="ph-dari" className="fi" type="date" name="dari" defaultValue={rentang.dari} style={{ fontSize: 11.5 }} /></div>
            <div><label className="flab" htmlFor="ph-sampai" style={{ fontSize: 10 }}>Sampai</label><input id="ph-sampai" className="fi" type="date" name="sampai" defaultValue={rentang.sampai} style={{ fontSize: 11.5 }} /></div>
            <button type="submit" className="btn-def" style={{ padding: "7px 12px", fontSize: 11.5 }}>Terapkan</button>
            <a href={unduh} className="btn-acc" style={{ padding: "7px 12px", fontSize: 11.5, textDecoration: "none", background: "#16a34a" }}><i className="ti ti-file-spreadsheet" /> Unduh Excel</a>
          </form>
        </div>
        {laporan && laporan.per_cabang.length === 0 && <div data-testid="laporan-kosong" style={{ color: "var(--td)", fontSize: 12, padding: "10px 0" }}>Tidak ada tamu Pet Hotel pada {tanggalPendekWIB(rentang.dari)} sampai {tanggalPendekWIB(rentang.sampai)}.</div>}
        {laporan && laporan.per_cabang.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 640 }}>
              <thead><tr><th>Cabang</th><th>Tamu</th><th>Hari inap</th><th>Feeding terjadwal</th><th>Selesai</th><th>Dilewati</th><th>Tanpa catatan</th><th>Kepatuhan</th><th>Visit lain</th><th>Foto/video</th></tr></thead>
              <tbody>
                {laporan.per_cabang.map((c) => (
                  <tr key={c.branch_id}>
                    <td>{c.branch_name}</td><td>{c.tamu}</td><td>{c.hari_inap}</td><td>{c.jatuh_tempo}</td><td>{c.selesai}</td><td>{c.dilewati}</td><td>{c.tanpa_catatan}</td>
                    <td>{c.kepatuhan_pct === null ? "—" : `${c.kepatuhan_pct}%`}</td><td>{c.sesi_tambahan}</td><td>{c.media}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {laporan && laporan.per_cabang.length > 0 && (
          <div style={{ marginTop: 12 }} data-testid="hunian">
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--tm)", marginBottom: 6 }}>Hunian per hari (jumlah tamu)</div>
            <div style={{ display: "flex", gap: 3, alignItems: "flex-end", height: 70, overflowX: "auto" }}>
              {laporan.per_hari.map((h) => {
                const maks = Math.max(1, ...laporan!.per_hari.map((x) => x.hunian));
                return (
                  <div key={h.tanggal} title={`${tanggalPendekWIB(h.tanggal)}: ${h.hunian} tamu`} style={{ flex: "1 0 14px", maxWidth: 28, textAlign: "center" }}>
                    <div style={{ fontSize: 9, color: "var(--tm)" }}>{h.hunian}</div>
                    <div style={{ height: Math.max(2, (h.hunian / maks) * 44), background: "var(--posb)", borderRadius: 3 }} />
                    <div style={{ fontSize: 8, color: "var(--tm)" }}>{h.tanggal.slice(8)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
