import Link from "next/link";
import { redirect } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { PilihKandang } from "@/components/kandang/PilihKandang";
import { SubmitButton } from "@/components/SubmitButton";
import { branchDisplayName } from "@/lib/branch-display";
import { CONDITION_LABEL } from "@/lib/inpatient";
import { STAY_TYPE_LABEL } from "@/lib/inpatient-stay";
import { cabangPunyaKandang, labelPeruntukan, persen, ringkasKandang, urutkanKode, type Kandang, type Penghuni } from "@/lib/kandang";
import { muatKeterisian, muatPapanKandang } from "@/lib/kandang-server";
import { bolehKelolaMaster } from "@/lib/master-guard";
import { availableOperationalBranches } from "@/lib/operational-branch";
import { adalahUuid, hariMenginap, tanggalPendekWIB, tanggalSah, tanggalWIB } from "@/lib/pet-hotel";
import { createClient } from "@/lib/supabase/server";
import { pilihKandang } from "./actions";

const SUKSES: Record<string, string> = { kandang: "Nomor kandang tersimpan.", "kandang-kosong": "Kandang dikosongkan." };
const mundur = (tanggal: string, hari: number) => new Date(new Date(`${tanggal}T00:00:00Z`).getTime() - hari * 86_400_000).toISOString().slice(0, 10);
const tujuan = (p: Penghuni) => (p.stay_type === "pet_hotel" ? `/klinik/pet-hotel/${p.stay_id}` : `/klinik/rawat-inap/${p.stay_id}`);
const teksPersen = (terisi: number, tersedia: number) => { const p = persen(terisi, tersedia); return p === null ? "—" : `${p}%`; };

function KotakKandang({ k }: { k: Kandang }) {
  const isi = k.penghuni.length > 0;
  const hotel = k.penghuni.some((p) => p.stay_type === "pet_hotel");
  const warna = !isi ? { bd: "#86efac", bg: "#f3fbf6", fg: "#15803d" } : hotel ? { bd: "#93c5fd", bg: "#eff6ff", fg: "#1d4ed8" } : { bd: "#fdba74", bg: "#fff7ed", fg: "#9a3412" };
  return (
    <div data-testid="kandang" data-terisi={isi ? "1" : "0"} style={{ border: `1px solid ${warna.bd}`, background: warna.bg, borderRadius: 10, padding: "10px 12px", minHeight: 92, minWidth: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "baseline" }}>
        <b style={{ fontSize: 17, color: "var(--sb)", overflowWrap: "anywhere" }}>{k.code}</b>
        <span style={{ fontSize: 11, fontWeight: 700, color: warna.fg }}>{isi ? (k.penghuni.length > 1 ? `Berbagi ${k.penghuni.length}` : "Terisi") : "Kosong"}</span>
      </div>
      {k.penghuni.map((p) => (
        <div key={p.stay_id} style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.35 }}>
          <Link href={tujuan(p)} style={{ fontWeight: 700, color: warna.fg }}>{p.pet_name ?? "Tanpa nama"}</Link>
          <div style={{ fontSize: 11, color: "var(--tm)" }}>
            {p.stay_type === "pet_hotel" ? "Pet hotel" : `Ranap · ${CONDITION_LABEL[p.condition_status as keyof typeof CONDITION_LABEL] ?? p.condition_status}`} · hari&nbsp;ke&#8209;{hariMenginap(p.admitted_at, null)}
          </div>
        </div>
      ))}
      {!isi && <div style={{ marginTop: 6, fontSize: 11, color: "var(--tm)" }}>{labelPeruntukan(k.peruntukan)}</div>}
      {k.catatan && <div style={{ marginTop: 4, fontSize: 11, color: "var(--tm)", overflowWrap: "anywhere" }}>{k.catatan}</div>}
    </div>
  );
}

// Papan kandang: kosong/terisi saat ini, pasien yang belum ditempatkan, dan angka keterisian. Hanya untuk internal klinik.
export default async function KandangPage({ searchParams }: { searchParams: Promise<{ cabang?: string; dari?: string; sampai?: string; error?: string; success?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const cabang = adalahUuid(sp.cabang) ? String(sp.cabang) : "";
  const hariIni = tanggalWIB(new Date());
  const sampai = sp.sampai && tanggalSah(sp.sampai) && sp.sampai <= hariIni ? sp.sampai : hariIni;
  const dari = sp.dari && tanggalSah(sp.dari) && sp.dari <= sampai && sp.dari >= mundur(sampai, 92) ? sp.dari : mundur(sampai, 6);
  const rentangDiubah = (!!sp.dari && sp.dari !== dari) || (!!sp.sampai && sp.sampai !== sampai);
  const [cabangBoleh, { data: katalog }, papan, keterisian, boleh] = await Promise.all([
    availableOperationalBranches(supabase, user.id, "klinik"),
    supabase.from("branches").select("code,name,type").eq("is_active", true),
    muatPapanKandang(supabase, cabang), muatKeterisian(supabase, dari, sampai, cabang), bolehKelolaMaster(),
  ]);
  const namaCabang = new Map(cabangBoleh.map((b) => [b.id, branchDisplayName(b, katalog ?? [])]));
  const nama = (id: string, asli: string) => namaCabang.get(id) ?? asli;
  const kembali = `/klinik/rawat-inap/kandang${cabang ? `?cabang=${cabang}` : ""}`;
  const atur = `/klinik/rawat-inap/kandang/atur${cabang ? `?cabang=${cabang}` : ""}`;
  const aktif = papan?.kandang.filter((k) => k.is_active) ?? [];
  const r = ringkasKandang(aktif);
  const perCabang = [...new Set(aktif.map((k) => k.branch_id))]
    .map((id) => ({ id, rows: urutkanKode(aktif.filter((k) => k.branch_id === id)) })).sort((a, b) => nama(a.id, a.rows[0].branch_name).localeCompare(nama(b.id, b.rows[0].branch_name)));
  const total = keterisian?.per_cabang.reduce((t, c) => ({ tersedia: t.tersedia + c.tersedia, terisi: t.terisi + c.terisi }), { tersedia: 0, terisi: 0 });

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <BackLink href="/klinik/rawat-inap" className="back-btn"><i className="ti ti-arrow-left" /> Rawat inap</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>KANDANG</div>
          <div style={{ fontSize: 12, color: "var(--tm)" }}>Kandang kosong dan terisi untuk rawat inap dan pet hotel</div>
        </div>
        <form method="GET" style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "flex-end", flexWrap: "wrap" }}>
          <label className="flab" style={{ margin: 0 }}>Cabang
            <select className="fi" name="cabang" defaultValue={cabang}>
              <option value="">Semua cabang</option>{cabangBoleh.map((b) => <option key={b.id} value={b.id}>{namaCabang.get(b.id)}</option>)}
            </select>
          </label>
          <button type="submit" className="btn-def">Tampilkan</button>
          {boleh && <Link href={atur} className="btn-acc" style={{ textDecoration: "none" }}><i className="ti ti-settings" /> Atur daftar kandang</Link>}
        </form>
      </div>
      {sp.error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{sp.error}</div>}
      {sp.success && SUKSES[sp.success] && <div role="status" className="p2ban" style={{ color: "#15803d" }}>{SUKSES[sp.success]}</div>}
      {!papan && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>Data kandang belum aktif atau belum dapat dimuat. Muat ulang halaman; bila tetap begini hubungi admin.</div>}

      {papan && (
        <>
          <div data-testid="ringkas-kandang" style={{ display: "flex", gap: "10px 28px", flexWrap: "wrap", alignItems: "baseline", marginBottom: 16 }}>
            <span style={{ fontSize: 26, fontWeight: 800, color: "var(--sb)" }}>{r.persen === null ? "—" : `${r.persen}%`} <span style={{ fontSize: 13, fontWeight: 600, color: "var(--tm)" }}>terisi sekarang</span></span>
            <span style={{ fontSize: 13 }}><b>{r.terisi}</b> terisi</span><span style={{ fontSize: 13 }}><b>{r.kosong}</b> kosong</span><span style={{ fontSize: 13 }}><b>{r.total}</b> kandang</span>
            {papan.tanpa_kandang.length > 0 && <a href="#belum" style={{ fontSize: 13, color: "#92400e" }}><b>{papan.tanpa_kandang.length}</b> hewan belum dipilihkan kandang</a>}
          </div>

          {!perCabang.length && (
            <div className="card" data-testid="kandang-belum-diisi" style={{ padding: 18, fontSize: 13, marginBottom: 14 }}>
              Daftar kandang {cabang ? "cabang ini" : ""} belum diisi. {boleh ? <Link href={atur}>Isi nomor kandang</Link> : "Minta Owner/Admin mengisinya lewat Atur daftar kandang."}
            </div>
          )}
          {perCabang.map(({ id, rows }) => {
            const c = ringkasKandang(rows);
            return (
              <section key={id} style={{ marginBottom: 20 }}>
                <div style={{ display: "flex", gap: 10, alignItems: "baseline", marginBottom: 8, flexWrap: "wrap" }}>
                  <h2 style={{ fontSize: 15, fontWeight: 800, color: "var(--sb)", margin: 0 }}>{nama(id, rows[0].branch_name)}</h2>
                  <span style={{ fontSize: 12, color: "var(--tm)" }}>{c.terisi} dari {c.total} terisi ({c.persen}%)</span>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(145px,1fr))", gap: 8 }}>{rows.map((k) => <KotakKandang key={k.id} k={k} />)}</div>
              </section>
            );
          })}
          {perCabang.length > 0 && <p style={{ fontSize: 11.5, color: "var(--tm)", margin: "-8px 0 18px" }}>Hijau kosong, oranye ranap, biru pet hotel. Ketuk nama hewan untuk membuka datanya. Kandang otomatis kosong saat pasien dipulangkan.</p>}

          {papan.tanpa_kandang.length > 0 && (
            <section id="belum" className="card" data-testid="belum-kandang" style={{ padding: 14, marginBottom: 18 }}>
              <h2 style={{ fontSize: 15, fontWeight: 800, color: "#92400e", margin: "0 0 2px" }}>Belum dipilihkan kandang</h2>
              <p style={{ fontSize: 12, color: "var(--tm)", margin: "0 0 8px" }}>Hewan ini sedang menginap tapi belum ikut dihitung di angka terisi.</p>
              {papan.tanpa_kandang.map((p) => (
                <div key={p.stay_id} style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap", padding: "10px 0", borderTop: ".5px solid var(--bd)" }}>
                  <div style={{ flex: "1 1 200px", fontSize: 13 }}>
                    <Link href={tujuan(p)} style={{ fontWeight: 700 }}>{p.pet_name ?? "Tanpa nama"}</Link> <span style={{ color: "var(--tm)" }}>{p.species}</span>
                    <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{STAY_TYPE_LABEL[p.stay_type]} · {p.owner_name ?? "—"} · {nama(p.branch_id, p.branch_name)}</div>
                  </div>
                  {cabangPunyaKandang(papan, p.branch_id) ? (
                    <form action={pilihKandang} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", flex: "1 1 280px" }}>
                      <input type="hidden" name="stayId" value={p.stay_id} /><input type="hidden" name="kembali" value={kembali} />
                      <div style={{ flex: "1 1 180px" }}><PilihKandang kandang={papan.kandang} branchId={p.branch_id} tipe={p.stay_type} label="Pilih kandang" /></div>
                      <SubmitButton className="btn-acc" pendingText="Menyimpan…">Simpan</SubmitButton>
                    </form>
                  ) : <span style={{ fontSize: 12, color: "var(--tm)" }}>Daftar kandang cabang ini belum diisi</span>}
                </div>
              ))}
            </section>
          )}

          <section className="card" data-testid="keterisian" style={{ padding: 14 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 10 }}>
              <div style={{ flex: "1 1 220px" }}>
                <h2 style={{ fontSize: 15, fontWeight: 800, color: "var(--sb)", margin: 0 }}>Angka keterisian</h2>
                <p style={{ fontSize: 12, color: "var(--tm)", margin: "2px 0 0" }}>Dihitung sejak kandang didaftarkan. Satu kandang terisi satu hari = 1.</p>
              </div>
              <form method="GET" style={{ display: "flex", gap: 6, alignItems: "flex-end", flexWrap: "wrap" }}>
                {cabang && <input type="hidden" name="cabang" value={cabang} />}
                <label className="flab" style={{ margin: 0 }}>Dari<input className="fi" type="date" name="dari" defaultValue={dari} max={hariIni} /></label>
                <label className="flab" style={{ margin: 0 }}>Sampai<input className="fi" type="date" name="sampai" defaultValue={sampai} max={hariIni} /></label>
                <button type="submit" className="btn-def">Hitung</button>
              </form>
            </div>
            {rentangDiubah && <p role="status" style={{ fontSize: 12, color: "#92400e" }}>Tanggal disesuaikan: paling lama 93 hari dan tidak melewati hari ini.</p>}
            {!keterisian && <p style={{ fontSize: 12.5, color: "#b91c1c" }}>Angka keterisian belum dapat dimuat.</p>}
            {keterisian && total && total.tersedia === 0 && <p style={{ fontSize: 12.5, color: "var(--tm)" }}>Belum ada kandang terdaftar pada tanggal ini.</p>}
            {keterisian && total && total.tersedia > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", gap: 20, alignItems: "start" }}>
                <table className="tbl"><thead><tr><th>Cabang</th><th style={{ textAlign: "right" }}>Hari kandang terisi</th><th style={{ textAlign: "right" }}>Keterisian</th></tr></thead><tbody>
                  {keterisian.per_cabang.filter((c) => c.tersedia > 0).map((c) => <tr key={c.branch_id}><td>{nama(c.branch_id, c.branch_name)}</td><td style={{ textAlign: "right" }}>{c.terisi} dari {c.tersedia}</td><td style={{ textAlign: "right", fontWeight: 700 }}>{teksPersen(c.terisi, c.tersedia)}</td></tr>)}
                  <tr><td><b>Total</b></td><td style={{ textAlign: "right" }}><b>{total.terisi} dari {total.tersedia}</b></td><td style={{ textAlign: "right" }}><b>{teksPersen(total.terisi, total.tersedia)}</b></td></tr>
                </tbody></table>
                <div style={{ maxHeight: 320, overflowY: "auto" }}>
                  <table className="tbl"><thead><tr><th>Tanggal</th><th style={{ textAlign: "right" }}>Terisi</th><th style={{ textAlign: "right" }}>Keterisian</th></tr></thead><tbody>
                    {[...keterisian.per_hari].reverse().filter((h) => h.tersedia > 0).map((h) => <tr key={h.tanggal}><td>{tanggalPendekWIB(h.tanggal)}</td><td style={{ textAlign: "right" }}>{h.terisi} dari {h.tersedia}</td><td style={{ textAlign: "right" }}>{teksPersen(h.terisi, h.tersedia)}</td></tr>)}
                  </tbody></table>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
