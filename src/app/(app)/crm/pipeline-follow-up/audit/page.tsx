import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { HALAMAN_PIPELINE, tanggalPendek } from "@/lib/followup-pipeline";
import { muat, muatStatus } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";

type Audit = { total: number; baris: { id: number; waktu: string; user: string | null; peran: string | null; aksi: string; kasus_id: string | null; rincian: Record<string, unknown> }[] };
const AKSI = ["buka_kartu", "salin_naskah", "buka_wa", "catat_kontak", "ekspor", "ubah_naskah", "buat_kasus", "tugaskan", "ambil", "set_izin", "atur_setelan", "atur_petugas"];

// Jejak audit (Owner saja): siapa membuka kartu/nomor, menyalin naskah, mencatat kontak, mengunduh, mengubah naskah. Tidak ada yang bisa dihapus atau diubah.
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ aksi?: string; hal?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  if (!st.ok || st.data.level !== "owner") return (<><Judul teks="Audit Pipeline" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? "Jejak audit hanya untuk Owner." : st.pesan} /></>);
  const aksi = AKSI.includes(sp.aksi ?? "") ? sp.aksi! : null;
  const hal = Math.max(1, Math.min(10000, Number.parseInt(sp.hal ?? "1", 10) || 1));
  const d = await muat<Audit>(supabase, "followup_audit_daftar", { p_aksi: aksi, p_halaman: hal, p_per: 50 });
  const tautan = (h: number) => `${HALAMAN_PIPELINE}/audit?hal=${h}${aksi ? `&aksi=${aksi}` : ""}`;
  return (
    <>
      <Judul teks="Audit Pipeline" balik={HALAMAN_PIPELINE} />
      <PipelineTab aktif="audit" manajer ringkasan owner />
      {!d.ok && <Galat pesan={d.pesan} />}
      {d.ok && (
        <>
          <form method="get" className="crm-sec" style={{ display: "flex", gap: 8, alignItems: "end", marginBottom: 10 }}>
            <label style={{ fontSize: 12 }}>Jenis<select name="aksi" defaultValue={aksi ?? ""} style={{ display: "block" }}><option value="">Semua</option>{AKSI.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
            <button type="submit" className="back-btn">Terapkan</button>
          </form>
          <div style={{ fontSize: 12, marginBottom: 6 }}>{d.data.total.toLocaleString("id-ID")} catatan (50 terbaru per halaman). {hal > 1 && <a href={tautan(hal - 1)}>Sebelumnya</a>} {d.data.total > hal * 50 && <a href={tautan(hal + 1)}>Berikutnya</a>}</div>
          <table className="tbl" style={{ width: "100%", fontSize: 12 }}>
            <thead><tr><th>Waktu</th><th>Siapa</th><th>Peran</th><th>Aksi</th><th>Rincian</th></tr></thead>
            <tbody>{d.data.baris.map((b) => <tr key={b.id}><td>{tanggalPendek(b.waktu)} {b.waktu.slice(11, 16)}</td><td>{b.user ?? "-"}</td><td>{b.peran ?? "-"}</td><td>{b.aksi}</td><td style={{ color: "var(--td)" }}>{JSON.stringify(b.rincian)}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </>
  );
}
