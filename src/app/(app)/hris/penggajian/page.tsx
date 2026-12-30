import Link from "next/link";
import { redirect } from "next/navigation";
import { muatPeringatanAturanKomisi } from "@/lib/komisi-data";
import { bolehKelolaPayroll, bolehLihatGaji } from "@/lib/master-guard";
import { bacaAturanGaji } from "@/lib/payroll-aturan";
import { periodeSah } from "@/lib/penggajian/tanggal";
import { createClient } from "@/lib/supabase/server";
import { hariIniWIB } from "@/lib/tanggal";
import { Dashboard } from "./Dashboard";
import { muatDashboard } from "./data";
import { TanpaAkses } from "./TanpaAkses";

type Sp = { periode?: string; success?: string; error?: string; insentif_tanpa_slip?: string; komisi_dokter_dilewati?: string; insentif_minus?: string };
export default async function PayrollPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const [boleh, kelola] = await Promise.all([bolehLihatGaji(), bolehKelolaPayroll()]);
  if (!boleh) return <TanpaAkses />;
  const iniBulan = hariIniWIB().slice(0, 7);
  if (sp.periode && !periodeSah(sp.periode)) redirect("/hris/penggajian");
  const periode = sp.periode ?? iniBulan;
  const supabase = await createClient();
  const [d, { tersimpan }, komisi] = await Promise.all([muatDashboard(supabase, periode), bacaAturanGaji(supabase), muatPeringatanAturanKomisi(supabase)]);
  const catatan = [
    sp.insentif_tanpa_slip && `Insentif dokter ini tidak masuk slip karena karyawannya tidak Aktif: ${sp.insentif_tanpa_slip}`,
    sp.komisi_dokter_dilewati && `Komisi Penjual dokter ini tidak dibayar karena sudah menerima insentif dokter: ${sp.komisi_dokter_dilewati}`,
    sp.insentif_minus && `Insentif dokter ini minus dan dibayar Rp 0: ${sp.insentif_minus}`,
  ].filter((x): x is string => !!x);
  return (
    <>
      {sp.error && <div className="gh-pesan m" role="alert"><i className="ti ti-alert-circle" /> <span>{sp.error}</span></div>}
      {sp.success === "hitung" && <div className="gh-pesan g" role="status"><i className="ti ti-circle-check" /> <span>Payroll selesai di-generate. Buka tiap kelompok slip untuk memeriksa rinciannya sebelum dibayar.</span></div>}
      {sp.success === "hitung" && catatan.map((c) => <div key={c} className="gh-pesan"><i className="ti ti-alert-triangle" /> <span>{c}</span></div>)}
      {kelola && !tersimpan && <div className="gh-pesan"><i className="ti ti-alert-triangle" /> <span>Aturan potongan telat dan tidak hadir belum pernah disimpan, jadi Generate Payroll akan ditolak. Isi dulu di <Link href="/pengaturan/gaji"><u>Aturan gaji</u></Link>.</span></div>}
      {kelola && komisi.length > 0 && <div className="gh-pesan"><i className="ti ti-alert-triangle" /> <div>Ada aturan komisi yang tidak membayar apa pun. Periksa di <Link href="/penjualan/komisi"><u>Komisi Penjual</u></Link>.<ul>{komisi.map((w) => <li key={w}>{w}</li>)}</ul></div></div>}
      <Dashboard key={periode} periode={periode} iniBulan={iniBulan} kelola={kelola} {...d} />
    </>
  );
}
