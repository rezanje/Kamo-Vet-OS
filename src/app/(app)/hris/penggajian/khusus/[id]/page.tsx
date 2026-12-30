import Link from "next/link";
import { notFound } from "next/navigation";
import { loadRekeningAktif, PilihRekening } from "@/components/PilihRekening";
import { SubmitButton } from "@/components/SubmitButton";
import { bolehKelolaPayroll, bolehLihatGaji } from "@/lib/master-guard";
import { bacaPayrollConfig } from "@/lib/penggajian/config";
import { createClient } from "@/lib/supabase/server";
import { hariIniWIB } from "@/lib/tanggal";
import { sahkanKhusus } from "../../actions";
import { AksiKelompok } from "../../AksiKelompok";
import { muatRun } from "../../data";
import { KelompokSlip } from "../../KelompokSlip";
import { TanpaAkses } from "../../TanpaAkses";

const tgl = (t: string) => new Date(`${t}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

export default async function SlipKhususPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ info?: string; error?: string; success?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [boleh, kelola] = await Promise.all([bolehLihatGaji(), bolehKelolaPayroll()]);
  if (!boleh) return <TanpaAkses />;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [d, rekening, config] = await Promise.all([muatRun(supabase, id), loadRekeningAktif(supabase), bacaPayrollConfig(supabase)]);
  if (!d) notFound();
  const { run, rows } = d, terkunci = run.status === "final", total = rows.reduce((a, r) => a + r.slip.total, 0), tunai = rows.reduce((a, r) => a + r.slip.tunai, 0);
  let pajak = "";
  if (config.pajak?.aktif && rows.some((r) => r.brutoPajak > 0)) {
    const { count } = await supabase.from("payrolls").select("id", { count: "exact", head: true }).eq("periode", run.periode).eq("status", "final");
    pajak = count ? "Gaji bulan ini sudah dibayar, jadi PPh 21 atas slip ini belum terpotong. Perhitungkan di masa pajak terakhir." : "PPh 21 atas slip ini dipotong di slip gaji bulanan pada bulan yang sama. Generate ulang gaji bulanan setelah slip ini selesai.";
  }
  return (
    <>
      <div className="gh-top">
        <Link href={`/hris/penggajian?periode=${run.periode}`} className="gh-btn kecil" aria-label="Kembali ke Payroll"><i className="ti ti-arrow-left" /></Link>
        <div><h1>{run.nama}</h1><p>{tgl(run.awal)} – {tgl(run.akhir)} · {rows.length} karyawan · {rp(total)} · {terkunci ? "Sudah Bayar" : "Siap Bayar"}</p></div>
        <div className="gh-kanan"><AksiKelompok periode={run.periode} run={id} terkunci={terkunci || !kelola} pajak={false} /></div>
      </div>
      {sp.error && <div className="gh-pesan m" role="alert"><i className="ti ti-alert-circle" /> <span>{sp.error}</span></div>}
      {sp.success === "sah" && <div className="gh-pesan g" role="status"><i className="ti ti-lock" /> <span>Slip dibayar dan masuk pembukuan. Angkanya sekarang terkunci.</span></div>}
      {sp.info && !terkunci && <div className="gh-pesan c" role="status"><i className="ti ti-info-circle" /> <span>{sp.info}</span></div>}
      {pajak && !terkunci && <div className="gh-pesan"><i className="ti ti-receipt-tax" /> <span>{pajak}</span></div>}
      <KelompokSlip rows={rows} periode={run.periode} khusus runId={id} terkunci={terkunci} kelola={kelola} />
      {!terkunci && rows.length > 0 && (
        <form action={sahkanKhusus} className="gh-kartu">
          <h2>Bayar slip ini</h2><p className="gh-sub">Mencatat pembayaran {rp(total)} ke pembukuan dan mengunci slip. Uangnya tetap ditransfer sendiri lewat bank.</p>
          <input type="hidden" name="run_id" value={id} />
          <div className="gh-sebaris" style={{ alignItems: "flex-end", gap: 12 }}>
            <label><span className="flab">Tanggal bayar</span><input className="fi" type="date" name="tanggal" required defaultValue={hariIniWIB()} /></label>
            <PilihRekening rekening={rekening} label={tunai ? `Transfer ${rp(total - tunai)} dari` : "Dibayar dari"} width={230} />
            {tunai > 0 && <PilihRekening rekening={rekening} name="tunai_account_id" label={`Tunai ${rp(tunai)} dari`} width={230} />}
            <SubmitButton className="gh-btn hijau" icon="ti-lock" pendingText="Membukukan…">Bayar &amp; kunci</SubmitButton>
          </div>
        </form>
      )}
    </>
  );
}
