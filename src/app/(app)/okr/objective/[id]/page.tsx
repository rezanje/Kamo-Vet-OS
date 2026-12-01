import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { coba, muatAkses, muatCabang, muatDetail, muatBulan, muatKatalog, muatPic } from "@/lib/okr-server";
import { LABEL_UNIT, adalahUuid, formatNilai, namaBulan, type UnitOkr } from "@/lib/okr";
import { Banner, BarProgres, FormArsip, FormItem, Galat, Kepala, LencanaSumber, RiwayatList, TabelKr, FormNilaiManual, persenSeharusnya } from "@/components/okr/OkrUi";
import s from "@/components/okr/okr.module.css";

// Detail Objective: ubah (nama, satuan, awal, target, arah, PIC, sumber nilai), daftar Key Result, arsip, riwayat.
export default async function ObjectivePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!adalahUuid(id)) return <Galat pesan="Objective tidak dikenal." />;
  const supabase = await createClient();
  const akses = await muatAkses(supabase);
  if (!akses.lihat) return <div className="card"><p>Anda belum punya akses ke OKR.</p></div>;
  const r = await coba(async () => {
    const d = await muatDetail(supabase, "objective", id);
    const o = d.item;
    const bulanData = await muatBulan(supabase, o.bulan, (o.unit as UnitOkr) ?? null, true);
    const krs = bulanData.objectives.find((x) => x.id === id)?.krs ?? [];
    const [katalog, cabang, pic] = akses.kelola ? await Promise.all([muatKatalog(supabase), muatCabang(supabase), muatPic(supabase)]) : [[], [], []];
    return { d, krs, katalog, cabang, pic };
  }, "Objective belum dapat dimuat.");
  if (!r.ok) return <><Kepala judul="Objective" kembali="/okr" /><Galat pesan={r.pesan} /></>;
  const { d, krs, katalog, cabang, pic } = r.v;
  const o = d.item;
  const kembali = `/okr?bulan=${o.bulan.slice(0, 7)}${o.unit ? `&unit=${o.unit}` : ""}`;
  const sendiri = `/okr/objective/${id}`;
  return (
    <>
      <Kepala judul={o.nama} kembali={kembali} />
      <Banner error={sp.error} success={sp.success} />
      <section className={`card ${s.obj}`}>
        <div className={s.unit}>{LABEL_UNIT[o.unit as UnitOkr] ?? o.unit} · {namaBulan(o.bulan)}{o.arsip ? " · ARSIP" : ""}</div>
        <div className={s.meta}>Awal {formatNilai(o.start_value, o.satuan)} → target {formatNilai(o.target_value, o.satuan)} · sekarang <strong>{o.nilai === null && o.metric_key ? "belum ada data" : formatNilai(o.nilai, o.satuan)}</strong> <LencanaSumber item={o} />{o.pic_label ? ` · PIC ${o.pic_label}` : ""}</div>
        <div style={{ maxWidth: 420, marginTop: 6 }}><BarProgres item={o} seharusnya={persenSeharusnya(o)} /></div>
      </section>

      <section className="card" style={{ padding: "10px 12px", marginBottom: 10 }} aria-label="Key Result">
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
          <h3 style={{ fontSize: 14, margin: 0, marginRight: "auto" }}>Key Result ({krs.filter((k) => !k.arsip).length})</h3>
          {akses.kelola && !o.arsip && <Link href={`/okr/kr/baru?objective=${id}`} prefetch={false} className="btn-acc" style={{ textDecoration: "none" }}><i className="ti ti-plus" /> Key Result baru</Link>}
        </div>
        <TabelKr krs={krs} />
      </section>

      {akses.kelola && !o.arsip && (
        <>
          <details className="card" style={{ padding: "10px 12px", marginBottom: 10 }}>
            <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 14 }}>Ubah Objective</summary>
            <div style={{ marginTop: 8 }}><FormItem tipe="objective" item={o} bulan={o.bulan} katalog={katalog} cabang={cabang} pic={pic} kembali={sendiri} kunci={crypto.randomUUID()} /></div>
          </details>
          <FormNilaiManual item={o} kembali={sendiri} kunci={crypto.randomUUID()} />
        </>
      )}
      {akses.kelola && <div style={{ margin: "10px 0" }}><FormArsip tipe="objective" id={id} arsip={o.arsip} kembali={sendiri} kunci={crypto.randomUUID()} label="Objective" /></div>}

      <section className="card" style={{ padding: "10px 12px" }} aria-label="Riwayat perubahan">
        <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Riwayat perubahan</h3>
        <RiwayatList riwayat={d.riwayat} />
      </section>
    </>
  );
}
