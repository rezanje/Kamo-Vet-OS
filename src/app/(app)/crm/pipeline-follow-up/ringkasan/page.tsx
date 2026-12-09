import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { HALAMAN_PIPELINE, persen } from "@/lib/followup-pipeline";
import { muat, muatStatus, pesanAkses } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";
import { SinkronTombol } from "@/components/followup-pipeline/SinkronTombol";
import { sinkronDatangAksi } from "../actions";

type Cel = { n: number; matang?: number; datang: number; persen: number | null };
type Baris = { cabang_id: string; cabang: string; segmen: string; segmen_nama: string; terdeteksi: number; ditugaskan: number; dihubungi: number; tertarik_janji: number; datang: number; ulang: number; ditolak: number; ditutup: number; kontrol: Cel; dihubungi_matang: Cel; itt: Cel };
type Ringkasan = { hari: string; jendela_hari: number; catatan: string; baris: Baris[]; total: Record<string, number> };

// Ringkasan manajer: corong per cabang dan segmen, serta perbandingan kelompok pembanding (tidak dihubungi) dengan yang dihubungi. Persentase hanya dari kasus yang sudah matang (14 hari berlalu).
export default async function RingkasanPage() {
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  const tolak = pesanAkses(st.ok ? st.data : null);
  if (!st.ok || tolak || !st.data.boleh_ringkasan) return (<><Judul teks="Ringkasan Pipeline" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? tolak ?? "Ringkasan hanya untuk Owner, Admin Umum, dan Admin pusat." : st.pesan} /></>);
  const r = await muat<Ringkasan>(supabase, "followup_ringkasan");
  const t = r.ok ? r.data.total : {};
  return (
    <>
      <Judul teks="Ringkasan Pipeline" balik={HALAMAN_PIPELINE} />
      <PipelineTab aktif="ringkasan" manajer={st.data.boleh_kelola} ringkasan owner={st.data.level === "owner"} />
      {!r.ok && <Galat pesan={r.pesan} />}
      {r.ok && (
        <>
          <div className="p2ban" style={{ fontSize: 11.5, marginBottom: 10 }}>{r.data.catatan}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            {[["Terdeteksi", t.terdeteksi], ["Ditugaskan", t.ditugaskan], ["Dihubungi", t.dihubungi], ["Tertarik/Janji", t.tertarik_janji], ["Datang", t.datang], ["Ulang", t.ulang], ["STOP", t.stop]].map(([j, v]) => (
              <div key={String(j)} className="crm-sec" style={{ margin: 0, padding: "10px 12px", minWidth: 110 }}><div style={{ fontSize: 9.5, color: "var(--td)", textTransform: "uppercase" }}>{j}</div><div style={{ fontSize: 19, fontWeight: 800 }}>{Number(v ?? 0).toLocaleString("id-ID")}</div></div>
            ))}
          </div>
          <div className="crm-sec" style={{ marginBottom: 10, fontSize: 12.5 }}>
            <b>Perbandingan {r.data.jendela_hari} hari</b> · Dihubungi (matang): {t.kontak_datang ?? 0}/{t.kontak_matang ?? 0} datang · Kelompok pembanding (matang): {t.kontrol_datang ?? 0}/{t.kontrol_matang ?? 0} datang · Semua yang dijadwalkan dihubungi (ITT): {t.itt_datang ?? 0}/{t.itt_matang ?? 0}
          </div>
          {st.data.boleh_ringkasan && <div style={{ marginBottom: 10 }}><SinkronTombol aksi={sinkronDatangAksi} /></div>}
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ width: "100%", fontSize: 12 }}>
              <thead><tr><th>Cabang</th><th>Segmen</th><th>Terdeteksi</th><th>Ditugaskan</th><th>Dihubungi</th><th>Tertarik/Janji</th><th>Datang</th><th>Ulang</th><th>Ditolak</th><th>Ditutup</th><th>Dihubungi datang</th><th>Pembanding datang</th></tr></thead>
              <tbody>
                {r.data.baris.length === 0 && <tr><td colSpan={12} style={{ padding: 12, color: "var(--td)" }}>Belum ada kasus.</td></tr>}
                {r.data.baris.map((b) => (
                  <tr key={b.cabang_id + b.segmen}>
                    <td>{b.cabang}</td><td>{b.segmen} · {b.segmen_nama}</td><td>{b.terdeteksi}</td><td>{b.ditugaskan}</td><td>{b.dihubungi}</td><td>{b.tertarik_janji}</td><td>{b.datang}</td><td>{b.ulang}</td><td>{b.ditolak}</td><td>{b.ditutup}</td>
                    <td>{b.dihubungi_matang.datang}/{b.dihubungi_matang.n} ({persen(b.dihubungi_matang.persen)})</td>
                    <td>{b.kontrol.n === 0 ? "-" : `${b.kontrol.datang}/${b.kontrol.matang} (${persen(b.kontrol.persen)})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: "var(--td)", marginTop: 8 }}>Data per {r.data.hari}. {st.data.boleh_kelola && <>Unduh: <a href={`${HALAMAN_PIPELINE}/unduh?format=xlsx`}>Excel</a> · <a href={`${HALAMAN_PIPELINE}/unduh?format=csv`}>CSV</a> (nomor lengkap hanya untuk Owner).</>}</div>
        </>
      )}
    </>
  );
}
