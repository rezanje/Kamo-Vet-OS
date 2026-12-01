import { createClient } from "@/lib/supabase/server";
import { OkrError, muatAkses, muatBulan } from "@/lib/okr-server";
import { LABEL_UNIT, awalBulan, bulanBerjalan, formatNilai, geserBulan, namaBulan, type UnitOkr } from "@/lib/okr";
import { hariIniWIB } from "@/lib/tanggal";
import { SubmitButton } from "@/components/SubmitButton";
import { Banner, Galat, Kepala } from "@/components/okr/OkrUi";
import { salinBulan } from "../actions";
import s from "@/components/okr/okr.module.css";

// Salin dari bulan lalu: pilih Objective/KR (tugas yang belum selesai ikut bila dicentang) dan isi awal/target baru sebelum disimpan.
export default async function SalinPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const akses = await muatAkses(supabase);
  const ke = awalBulan(sp.ke) ?? bulanBerjalan(hariIniWIB());
  const dari = awalBulan(sp.dari) ?? geserBulan(ke, -1);
  const kembali = `/okr?bulan=${ke.slice(0, 7)}`;
  if (!akses.kelola) return <><Kepala judul="Salin dari bulan lalu" kembali={kembali} /><Galat pesan="Hanya pemegang hak “OKR — kelola” yang boleh menyalin OKR." /></>;
  try {
    const asal = await muatBulan(supabase, dari, null, false);
    const kunci = crypto.randomUUID();
    return (
      <>
        <Kepala judul={`Salin ${namaBulan(dari)} → ${namaBulan(ke)}`} kembali={kembali} />
        <Banner error={sp.error} />
        <form method="get" action="/okr/salin" className={s.saring}>
          <label>Salin dari<input type="month" name="dari" className="inp" defaultValue={dari.slice(0, 7)} /></label>
          <label>Ke bulan<input type="month" name="ke" className="inp" defaultValue={ke.slice(0, 7)} /></label>
          <button className="btn-def" type="submit">Ganti bulan</button>
        </form>
        {asal.objectives.length === 0 ? <div className="card"><div className={s.kosong}>Tidak ada Objective aktif di {namaBulan(dari)}.</div></div> : (
          <form action={salinBulan} className={s.form}>
            <input type="hidden" name="request_key" value={kunci} /><input type="hidden" name="kembali" value={`/okr/salin?dari=${dari.slice(0, 7)}&ke=${ke.slice(0, 7)}`} />
            <input type="hidden" name="dari" value={dari} /><input type="hidden" name="ke" value={ke} />
            <div className={s.meta}>Nilai awal dan target di bawah adalah <strong>usulan bulan baru</strong> (bawaan = nilai bulan lalu): ubah sebelum menyimpan. Nilai sekarang/progres tidak ikut disalin; hanya tugas yang belum selesai yang bisa disalin (status kembali “Belum”).</div>
            {asal.objectives.map((o) => (
              <section key={o.id} className={`card ${s.obj}`}>
                <label style={{ display: "flex", flexDirection: "row", gap: 6, alignItems: "center", fontWeight: 700 }}><input type="checkbox" name="obj" value={o.id} defaultChecked /> <span>{o.nama} <span className={s.meta}>({LABEL_UNIT[o.unit as UnitOkr] ?? o.unit})</span></span></label>
                <div className={s.grid} style={{ margin: "6px 0" }}>
                  <label>Awal<input name={`start_${o.id}`} className="inp" inputMode="decimal" defaultValue={o.start_value ?? ""} aria-label={`Awal ${o.nama}`} /></label>
                  <label>Target<input name={`target_${o.id}`} className="inp" inputMode="decimal" defaultValue={o.target_value ?? ""} aria-label={`Target ${o.nama}`} /></label>
                </div>
                {(o.krs ?? []).map((k) => (
                  <div key={k.id} style={{ borderTop: ".5px solid var(--bd)", padding: "6px 0" }}>
                    <label style={{ display: "flex", flexDirection: "row", gap: 6, alignItems: "center", fontSize: 12.5 }}><input type="checkbox" name={`kr_${o.id}`} value={k.id} defaultChecked /> {k.nama} <span className={s.meta}>(lalu: {formatNilai(k.start_value, k.satuan)} → {formatNilai(k.target_value, k.satuan)}; {k.tugas ? `${k.tugas.total - k.tugas.selesai} tugas belum selesai` : "tanpa tugas"})</span></label>
                    <div className={s.grid} style={{ marginTop: 4 }}>
                      <label>Awal<input name={`start_${k.id}`} className="inp" inputMode="decimal" defaultValue={k.start_value ?? ""} aria-label={`Awal ${k.nama}`} /></label>
                      <label>Target<input name={`target_${k.id}`} className="inp" inputMode="decimal" defaultValue={k.target_value ?? ""} aria-label={`Target ${k.nama}`} /></label>
                      <label style={{ display: "flex", flexDirection: "row", gap: 4, alignItems: "center" }}><input type="checkbox" name={`tugas_${k.id}`} value="1" defaultChecked /> salin tugas yang belum selesai</label>
                    </div>
                  </div>
                ))}
              </section>
            ))}
            <div><SubmitButton className="btn-acc" icon="ti-copy">Salin ke {namaBulan(ke)}</SubmitButton></div>
          </form>
        )}
      </>
    );
  } catch (e) {
    return <Galat pesan={e instanceof OkrError ? e.message : "Halaman belum dapat dimuat."} />;
  }
}
