import { BackLink } from "@/components/BackLink";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MAKS_BARIS_TRANSFER, NAMA_TEMPLATE_CSV, NAMA_TEMPLATE_XLSX } from "@/lib/transfer-impor";
import { muatRekeningImpor, PERAN_IMPOR_TRANSFER } from "./data";
import { ImporTransferForm } from "./ImporTransferForm";

export default async function ImporTransferPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || !PERAN_IMPOR_TRANSFER.includes(profile.role)) {
    return <div className="p2ban">Hanya OWNER/ADMIN/FINANCE aktif yang dapat mengimpor transfer.</div>;
  }
  let rekening: Awaited<ReturnType<typeof muatRekeningImpor>> = [];
  let galat = false;
  try { rekening = (await muatRekeningImpor(supabase)).filter((r) => r.is_active); } catch { galat = true; }

  return <>
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
      <BackLink href="/kas-bank/transfer" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</BackLink>
      <span style={{ color: "var(--td)" }}>·</span>
      <span style={{ fontSize: 13, fontWeight: 500 }}>Impor Transfer Kas/Bank</span>
    </div>
    <section className="crm-sec">
      <h2>Impor transfer antar rekening dari Excel/CSV</h2>
      <ol style={{ fontSize: 12, lineHeight: 1.7, margin: "0 0 10px 18px" }}>
        <li>Unduh format <a href="/kas-bank/transfer/impor/template">{NAMA_TEMPLATE_XLSX}</a> (sudah berisi dropdown cabang dan rekening dari sheet Daftar rekening/Daftar cabang) atau <a href="/kas-bank/transfer/impor/template?format=csv">{NAMA_TEMPLATE_CSV}</a>. Kolom: Tanggal, Cabang Asal, Rekening Asal, Cabang Tujuan, Rekening Tujuan, Nominal, Keterangan, Nomor Referensi (opsional), Biaya Admin (opsional).</li>
        <li>Isi satu baris per transfer (maksimal {MAKS_BARIS_TRANSFER} baris); di Excel cukup memilih dari dropdown. Cabang Asal/Tujuan terisi otomatis dari rekening; pilih cabang sendiri bila rekeningnya tidak terikat cabang (bank/Pusat), atau kosongkan. Rekening milik satu cabang hanya cocok dengan cabang itu. Di CSV, rekening boleh ditulis dengan kode akun atau nama persis seperti di daftar di bawah.</li>
        <li>Unggah lalu <strong>Periksa berkas</strong>. Tidak ada yang tersimpan pada langkah ini; setiap baris diperiksa dan diberi status OK atau masalahnya.</li>
        <li>Bila semua baris OK, tekan <strong>Posting</strong>. Transfer dicatat lewat jalur resmi yang sama dengan formulir Transfer Bank (jurnal, nomor TF, kunci periode, cabang).</li>
      </ol>
      <div className="p2ban" role="note" style={{ display: "block", lineHeight: 1.6 }}>
        <strong>Cara kerja:</strong> bila ada satu baris saja yang bermasalah, <strong>tidak ada</strong> yang diposting. Saat posting, baris dikirim satu per satu; kalau terhenti di tengah (mis. koneksi), unggah <em>berkas yang sama</em> lagi: baris yang sudah terposting dikenali dan tidak dicatat dua kali, sisanya dilanjutkan.
      </div>
    </section>
    <section className="crm-sec">
      <ImporTransferForm />
    </section>
    <section className="crm-sec">
      <details>
        <summary style={{ cursor: "pointer", fontSize: 12 }}>Daftar rekening aktif ({rekening.length}) — salin kode atau nama persis</summary>
        {galat ? <div role="alert" className="p2ban">Daftar rekening gagal dimuat. Muat ulang halaman.</div> : <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 560 }}>
            <thead><tr><th>Kode</th><th>Nama rekening</th><th>Jenis</th><th>Cabang</th></tr></thead>
            <tbody>{rekening.map((r) => <tr key={r.id}>
              <td style={{ fontSize: 11 }}>{r.coa_code}</td><td style={{ fontSize: 11 }}>{r.nama}</td>
              <td style={{ fontSize: 11 }}>{r.jenis ?? ""}</td><td style={{ fontSize: 11 }}>{r.cabang ?? "Pusat / tanpa cabang"}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </details>
    </section>
  </>;
}
