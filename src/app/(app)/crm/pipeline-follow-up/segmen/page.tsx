import Link from "next/link";
import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { HALAMAN_PIPELINE } from "@/lib/followup-pipeline";
import { muat, muatStatus, pesanAkses } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";

type Seg = { kode: string; nama: string; tujuan: string; prioritas: number; kontrol_boleh: boolean; perkiraan: boolean; deskripsi: string };

// Daftar segmen (definisi + urutan prioritas: satu pelanggan = satu segmen teratas). Segmen grooming mengikuti halaman Segmen Grooming yang sudah ada (hanya baca).
export default async function SegmenPage() {
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  const tolak = pesanAkses(st.ok ? st.data : null);
  if (!st.ok || tolak || !st.data.boleh_ringkasan) return (<><Judul teks="Segmen" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? tolak ?? "Hanya untuk Owner, Admin Umum, dan Admin pusat." : st.pesan} /></>);
  const k = await muat<{ segmen: Seg[] }>(supabase, "followup_konfigurasi");
  return (
    <>
      <Judul teks="Segmen" balik={HALAMAN_PIPELINE} />
      <PipelineTab aktif="segmen" manajer={st.data.boleh_kelola} ringkasan owner={st.data.level === "owner"} />
      <div className="p2ban" style={{ fontSize: 11.5, marginBottom: 10 }}>Sumber grooming: <Link href="/crm/grooming-loyalti/segmen">Segmen Grooming</Link> (stempel dari nota lunas + sheet impor). Segmen vaksin dan Feeder Club tetap mati sampai aturannya ditetapkan Owner.</div>
      {!k.ok && <Galat pesan={k.pesan} />}
      {k.ok && (
        <table className="tbl" style={{ width: "100%", fontSize: 12.5 }}>
          <thead><tr><th>Prioritas</th><th>Kode</th><th>Segmen</th><th>Tujuan</th><th>Pembanding</th><th>Catatan</th></tr></thead>
          <tbody>{k.data.segmen.map((s) => <tr key={s.kode}><td>{s.prioritas}</td><td>{s.kode}</td><td>{s.nama}{s.perkiraan && <span style={{ color: "#b45309" }}> · perkiraan</span>}</td><td>{s.tujuan}</td><td>{s.kontrol_boleh ? "ya" : "tidak"}</td><td style={{ color: "var(--td)" }}>{s.deskripsi}</td></tr>)}</tbody>
        </table>
      )}
    </>
  );
}
