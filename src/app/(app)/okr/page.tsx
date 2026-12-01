import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { OkrError, muatAkses, muatBulan, muatDaftarBulan, muatTugasSaya } from "@/lib/okr-server";
import { LABEL_UNIT, UNIT_OKR, awalBulan, bulanBerjalan, formatNilai, geserBulan, namaBulan, rataProgres, tanggalPendek, type UnitOkr } from "@/lib/okr";
import { hariIniWIB } from "@/lib/tanggal";
import { SubmitButton } from "@/components/SubmitButton";
import { Banner, BarProgres, Galat, Kepala, LencanaSumber, TabelKr, persenSeharusnya } from "@/components/okr/OkrUi";
import { PembaruOtomatis } from "@/components/okr/PembaruOtomatis";
import { perbaruiBulan, perbaruiOtomatis, simpanTugas } from "./actions";
import s from "@/components/okr/okr.module.css";

type SP = Record<string, string | string[] | undefined>;
const satu = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

// OKR: pengganti Google Sheet "OKR 2026". Hak (okr.lihat / okr.kelola) ditentukan database; layar ini hanya menampilkan.
export default async function OkrPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const akses = await muatAkses(supabase);
  if (!akses.lihat) return <div className="card"><Kepala judul="OKR" /><p>Anda belum punya akses ke OKR. Minta Owner mencentang “OKR — lihat” di Pengaturan → Akses Grup.</p></div>;

  const hariIni = hariIniWIB();
  const bulan = awalBulan(satu(sp.bulan)) ?? bulanBerjalan(hariIni);
  const unitSp = satu(sp.unit);
  const unit = (UNIT_OKR as readonly string[]).includes(unitSp ?? "") ? (unitSp as UnitOkr) : null;
  const arsip = satu(sp.arsip) === "1" && akses.kelola;
  const kembali = `/okr?bulan=${bulan.slice(0, 7)}${unit ? `&unit=${unit}` : ""}${arsip ? "&arsip=1" : ""}`;

  let data: Awaited<ReturnType<typeof muatBulan>>, daftar: Awaited<ReturnType<typeof muatDaftarBulan>>, saya: Awaited<ReturnType<typeof muatTugasSaya>>;
  try {
    [data, daftar, saya] = await Promise.all([muatBulan(supabase, bulan, unit, arsip), muatDaftarBulan(supabase), muatTugasSaya(supabase)]);
  } catch (e) {
    return <><Kepala judul="OKR" /><Galat pesan={e instanceof OkrError ? e.message : "OKR belum dapat dimuat. Muat ulang sebentar lagi."} /></>;
  }
  const kunci = crypto.randomUUID();
  const sayaBelum = saya.filter((t) => t.status !== "Selesai").slice(0, 30);
  const adaOtomatis = data.objectives.some((o) => o.metric_key || (o.krs ?? []).some((k) => k.metric_key));
  const basi = data.objectives.some((o) => (o.metric_key && o.tanggal_nilai !== hariIni) || (o.krs ?? []).some((k) => k.metric_key && k.tanggal_nilai !== hariIni));
  const bulanIni = bulan === bulanBerjalan(hariIni);
  const bulanAda = new Set(daftar.map((b) => b.bulan));
  const pilihanBulan = [...new Set([bulan, bulanBerjalan(hariIni), geserBulan(bulanBerjalan(hariIni), -1), ...daftar.map((b) => b.bulan)])].sort().reverse();
  const bulanLalu = geserBulan(bulan, -1);

  return (
    <>
      <Kepala judul="OKR" />
      <Banner error={satu(sp.error)} success={satu(sp.success)} />
      {bulanIni && adaOtomatis && basi && <PembaruOtomatis bulan={bulan} hariIni={hariIni} aksi={perbaruiOtomatis} />}

      <form method="get" action="/okr" className={s.saring} aria-label="Pilih bulan dan unit">
        <label>Bulan<select name="bulan" className="fi" defaultValue={bulan.slice(0, 7)}>{pilihanBulan.map((b) => <option key={b} value={b.slice(0, 7)}>{namaBulan(b)}{bulanAda.has(b) ? "" : " (kosong)"}</option>)}</select></label>
        <label>Unit<select name="unit" className="fi" defaultValue={unit ?? ""}><option value="">Semua unit</option>{UNIT_OKR.map((u) => <option key={u} value={u}>{LABEL_UNIT[u]}</option>)}</select></label>
        {akses.kelola && <label style={{ flexDirection: "row", display: "flex", alignItems: "center", gap: 4 }}><input type="checkbox" name="arsip" value="1" defaultChecked={arsip} /> tampilkan arsip</label>}
        <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
      </form>

      <div className={s.aksi}>
        <form action={perbaruiBulan} style={{ display: "inline" }}>
          <input type="hidden" name="request_key" value={kunci} /><input type="hidden" name="bulan" value={bulan} /><input type="hidden" name="kembali" value={kembali} />
          <SubmitButton className="btn-def" icon="ti-refresh">Perbarui dari data sistem</SubmitButton>
        </form>
        {akses.kelola && <Link href={`/okr/baru?bulan=${bulan.slice(0, 7)}${unit ? `&unit=${unit}` : ""}`} prefetch={false} className="btn-acc" style={{ textDecoration: "none" }}><i className="ti ti-plus" /> Objective baru</Link>}
        {akses.kelola && <Link href={`/okr/salin?ke=${bulan.slice(0, 7)}&dari=${bulanLalu.slice(0, 7)}`} prefetch={false} className="btn-def" style={{ textDecoration: "none" }}><i className="ti ti-copy" /> Salin dari bulan lalu</Link>}
        <span className={s.meta}>Hari ke-{data.hari_berjalan} dari {data.hari_bulan}{bulanIni ? ` · hari ini ${tanggalPendek(hariIni)}` : ""} · penanda hitam pada bar = seharusnya hari ini</span>
      </div>

      {sayaBelum.length > 0 && (
        <details className="card" open={sayaBelum.length <= 4} aria-label="Tugas saya" style={{ padding: "8px 12px", marginBottom: 10 }}>
          <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 700 }}><i className="ti ti-user-check" /> Tugas saya ({sayaBelum.length} belum selesai)</summary>
          <div className={s.tabel} style={{ marginTop: 6 }}>
            <table className="tbl"><thead><tr><th>Tugas</th><th>Key Result</th><th>Tenggat</th><th>Status &amp; report</th></tr></thead>
              <tbody>{sayaBelum.map((t) => (
                <tr key={t.id}>
                  <td>{t.judul}</td><td><Link href={`/okr/kr/${t.kr_id}`} prefetch={false}>{t.kr}</Link></td><td>{tanggalPendek(t.deadline)}</td>
                  <td>
                    <form action={simpanTugas} style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                      <input type="hidden" name="request_key" value={crypto.randomUUID()} /><input type="hidden" name="kembali" value={kembali} />
                      <input type="hidden" name="id" value={t.id} /><input type="hidden" name="kr_id" value={t.kr_id} /><input type="hidden" name="mode" value="pic" />
                      <select name="status" className="fi" defaultValue={t.status} aria-label={`Status ${t.judul}`}>{["Belum", "Berjalan", "Selesai", "Tertunda"].map((x) => <option key={x}>{x}</option>)}</select>
                      <input name="report" className="fi" defaultValue={t.report ?? ""} placeholder="Report" maxLength={4000} aria-label={`Report ${t.judul}`} style={{ minWidth: 140 }} />
                      <SubmitButton className="btn-def" icon="ti-device-floppy">Simpan</SubmitButton>
                    </form>
                  </td>
                </tr>))}
              </tbody></table>
          </div>
        </details>
      )}

      {data.objectives.length === 0 ? (
        <div className="card"><div className={s.kosong}>
          Belum ada OKR untuk {namaBulan(bulan)}{unit ? ` (${LABEL_UNIT[unit]})` : ""}.{" "}
          {akses.kelola ? "Buat Objective baru, atau salin dari bulan lalu." : "Minta Owner/Admin menambahkannya."}
        </div></div>
      ) : data.objectives.map((o) => {
        const krs = o.krs ?? [];
        const rata = rataProgres(krs);
        return (
          <section key={o.id} className={`card ${s.obj}`} aria-label={`Objective ${o.nama}`} style={o.arsip ? { opacity: 0.6 } : undefined}>
            <div className={s.objKepala}>
              <div>
                <div className={s.unit}>{LABEL_UNIT[o.unit as UnitOkr] ?? o.unit}{o.arsip ? " · arsip" : ""}</div>
                <Link href={`/okr/objective/${o.id}`} prefetch={false} className={s.objNama}>{o.nama}</Link>
                <div className={s.meta}>Awal {formatNilai(o.start_value, o.satuan)} → target {formatNilai(o.target_value, o.satuan)} · sekarang <strong>{o.nilai === null && o.metric_key ? "belum ada data" : formatNilai(o.nilai, o.satuan)}</strong> <LencanaSumber item={o} />{o.pic_label ? ` · PIC ${o.pic_label}` : ""}</div>
              </div>
              <div><BarProgres item={o} seharusnya={persenSeharusnya(o)} /><div className={s.meta}>Seharusnya hari ini: {formatNilai(o.target_berjalan, o.satuan)}</div></div>
              <div className={s.meta} style={{ textAlign: "right" }}>{krs.length} KR{rata !== null ? ` · rata-rata ${Math.round(rata)}%` : ""}</div>
            </div>
            <TabelKr krs={krs} />
          </section>
        );
      })}
    </>
  );
}
