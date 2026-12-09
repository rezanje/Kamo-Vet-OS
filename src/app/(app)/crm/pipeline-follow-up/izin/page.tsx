import { IzinPanel } from "@/components/followup-pipeline/IzinPanel";
import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { HALAMAN_PIPELINE, STATUS_IZIN, tanggalPendek } from "@/lib/followup-pipeline";
import { muat, muatStatus, pesanAkses } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";
import { cariPelangganAksi, izinSetAksi } from "../actions";

type Daftar = { jumlah_izin: number; jumlah_stop: number; total: number; baris: { customer_id: string; nama: string; hp: string | null; status: string; sumber: string; waktu: string; oleh: string | null }[] };

// STOP / Izin. Daftar (tersamar) hanya untuk Owner/Admin Umum/Admin pusat; petugas mencatat izin/STOP dari kartu pelanggan yang ditugaskan kepadanya.
export default async function IzinPage({ searchParams }: { searchParams: Promise<{ status?: string; hal?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  const tolak = pesanAkses(st.ok ? st.data : null);
  if (!st.ok || tolak) return (<><Judul teks="STOP / Izin" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? tolak ?? "" : st.pesan} /></>);
  const s = st.data;
  const status = sp.status === "izin" || sp.status === "stop" ? sp.status : null;
  const hal = Math.max(1, Math.min(10000, Number.parseInt(sp.hal ?? "1", 10) || 1));
  const d = s.boleh_ringkasan ? await muat<Daftar>(supabase, "followup_izin_daftar", { p_status: status, p_halaman: hal, p_per: 50 }) : null;
  return (
    <>
      <Judul teks="STOP / Izin" balik={HALAMAN_PIPELINE} />
      <PipelineTab aktif="izin" manajer={s.boleh_kelola} ringkasan={s.boleh_ringkasan} owner={s.level === "owner"} />
      <div className="p2ban" style={{ fontSize: 11.5, marginBottom: 10 }}>Pelanggan yang membalas STOP tidak akan pernah dihubungi lagi. Setiap perubahan tercatat (siapa, kapan, sumbernya); tidak ada yang dihapus.{s.izin_wajib ? " Saat ini hanya pelanggan yang sudah memberi izin yang masuk daftar kerja." : " Izin pelanggan belum diwajibkan; STOP tetap selalu dihormati."}</div>
      <IzinPanel cari={cariPelangganAksi} setIzin={izinSetAksi} bolehIzin={s.boleh_kelola} />
      {d && !d.ok && <Galat pesan={d.pesan} />}
      {d && d.ok && (
        <>
          <div style={{ fontSize: 12.5, marginBottom: 6 }}>Izin: <b>{d.data.jumlah_izin}</b> · STOP: <b>{d.data.jumlah_stop}</b> · <a href={`${HALAMAN_PIPELINE}/izin?status=stop`}>hanya STOP</a> · <a href={`${HALAMAN_PIPELINE}/izin?status=izin`}>hanya izin</a> · <a href={`${HALAMAN_PIPELINE}/izin`}>semua</a></div>
          <table className="tbl" style={{ width: "100%", fontSize: 12.5 }}>
            <thead><tr><th>Pelanggan</th><th>Status</th><th>Sumber</th><th>Waktu</th><th>Oleh</th></tr></thead>
            <tbody>
              {d.data.baris.length === 0 && <tr><td colSpan={5} style={{ padding: 12, color: "var(--td)" }}>Belum ada catatan.</td></tr>}
              {d.data.baris.map((b) => <tr key={b.customer_id}><td>{b.nama} <span style={{ color: "var(--td)" }}>{b.hp ?? ""}</span></td><td>{STATUS_IZIN[b.status] ?? b.status}</td><td>{b.sumber}</td><td>{tanggalPendek(b.waktu)}</td><td>{b.oleh ?? "-"}</td></tr>)}
            </tbody>
          </table>
        </>
      )}
      <div style={{ fontSize: 11, color: "var(--td)", marginTop: 10 }}>Rekomendasi (butuh keputusan Owner): kasir wajib menanyakan izin saat mendaftarkan pelanggan. Tahap 1 hanya menyediakan tempat menyimpannya; kasir belum diubah.</div>
    </>
  );
}
