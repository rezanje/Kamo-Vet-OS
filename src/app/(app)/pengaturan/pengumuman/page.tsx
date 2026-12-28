import Link from "next/link";
import { redirect } from "next/navigation";
import { SecHeader } from "@/components/SecHeader";
import { bolehKelolaMaster } from "@/lib/master-guard";
import { PERAN_PENGUMUMAN, bacaLangkah, pilihanHalaman, type PengumumanAdmin } from "@/lib/pengumuman";
import { createClient } from "@/lib/supabase/server";
import { CobaTur } from "./CobaTur";
import { PengumumanForm } from "./PengumumanForm";

const BERHASIL: Record<string, string> = {
  tampil: "Tersimpan. Pengumuman tampil ke peran yang dipilih saat mereka membuka atau memuat ulang aplikasi.",
  simpan: "Tersimpan, belum ditampilkan. Tekan Coba untuk ngecek langkahnya, lalu Ubah dan centang Tampilkan.",
};
const label = (id: string) => PERAN_PENGUMUMAN.find((p) => p.id === id)?.label ?? id;

export default async function PengumumanPage({ searchParams }: { searchParams: Promise<{ error?: string; success?: string; ubah?: string; tersimpan?: string }> }) {
  const { error, success, ubah, tersimpan } = await searchParams;
  const boleh = await bolehKelolaMaster();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data, error: galat } = boleh ? await supabase.rpc("pengumuman_fitur_daftar") : { data: [], error: null };
  const daftar = ((data ?? []) as PengumumanAdmin[]).map((p) => ({ ...p, langkah: bacaLangkah(p.langkah) }));
  const diubah = daftar.find((p) => p.id === ubah);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pengaturan" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Pengumuman Fitur</span>
      </div>
      {error && <div role="alert" className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {error}</div>}
      {success && BERHASIL[success] && <div role="status" className="p2ban" style={{ background: "#f0fdf4", border: ".5px solid #86efac", color: "#166534" }}><i className="ti ti-circle-check" /> {BERHASIL[success]}</div>}

      {!boleh ? <div className="p2ban"><i className="ti ti-lock" /> Hanya Super Admin/Admin yang bisa mengatur pengumuman.</div> : <>
        <div className="crm-sec">
          <SecHeader num="01" title="DAFTAR PENGUMUMAN" desc="Banner di atas aplikasi, cuma muncul buat peran yang dipilih sampai mereka menekan Udah paham." />
          {galat ? <p role="alert">Daftar pengumuman belum bisa dimuat. Muat ulang halaman.</p> : (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 720 }}>
                <thead><tr><th>Judul</th><th>Untuk</th><th>Langkah</th><th>Udah paham</th><th>Status</th><th>Aksi</th></tr></thead>
                <tbody>
                  {daftar.map((p) => (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 600 }}>{p.judul}</td>
                      <td>{p.peran.map(label).join(", ")}</td>
                      <td>{p.langkah.length || "Tanpa langkah"}</td>
                      <td>{p.jumlah_paham} dari {p.jumlah_sasaran} akun</td>
                      <td><span className={`bge ${p.aktif ? "g" : "x"}`}>{p.aktif ? "Tampil" : "Tidak tampil"}</span></td>
                      <td>
                        <div style={{ display: "flex", gap: 6 }}>
                          {p.langkah.length > 0 && <CobaTur userId={user.id} id={p.id} judul={p.judul} langkah={p.langkah} />}
                          <Link href={`/pengaturan/pengumuman?ubah=${p.id}#isian`} className="btn-def" style={{ textDecoration: "none" }}>Ubah</Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {daftar.length === 0 && <tr><td colSpan={6} style={{ color: "var(--tm)" }}>Belum ada pengumuman. Buat yang pertama di bawah.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="crm-sec" id="isian">
          <SecHeader num="02" title={diubah ? "UBAH PENGUMUMAN" : "PENGUMUMAN BARU"} desc="Tulis apa yang baru, siapa yang perlu tahu, dan langkah-langkah pakainya." />
          {/* Kunci ikut pengumuman yang baru tersimpan: formulir kembali kosong, tidak tersimpan dua kali. */}
          <PengumumanForm key={diubah?.id ?? `baru-${tersimpan ?? ""}`} awal={diubah ?? null} halaman={pilihanHalaman()} />
        </div>
      </>}
    </>
  );
}
