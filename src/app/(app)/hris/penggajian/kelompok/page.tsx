import Link from "next/link";
import { redirect } from "next/navigation";
import { bolehKelolaPayroll, bolehLihatGaji } from "@/lib/master-guard";
import { GAJI_POKOK_KOSONG } from "@/lib/penggajian/susun-slip";
import { periodeSah } from "@/lib/penggajian/tanggal";
import { createClient } from "@/lib/supabase/server";
import { AksiKelompok } from "../AksiKelompok";
import { muatSlipBulanan, NAMA_TANPA_SLIP } from "../data";
import { KelompokSlip } from "../KelompokSlip";
import { TanpaAkses } from "../TanpaAkses";

const tgl = (t: string) => new Date(`${t}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;

export default async function KelompokPage({ searchParams }: { searchParams: Promise<{ periode?: string; grup?: string }> }) {
  const { periode, grup } = await searchParams;
  const [boleh, kelola] = await Promise.all([bolehLihatGaji(), bolehKelolaPayroll()]);
  if (!boleh) return <TanpaAkses />;
  if (!periodeSah(periode)) redirect("/hris/penggajian");
  const rows = (await muatSlipBulanan(await createClient(), periode)).filter((r) => r.grup === grup);
  if (!rows.length) redirect(`/hris/penggajian?periode=${periode}`);
  const h = rows[0].hitung.slip, terkunci = rows.every((r) => r.dibayar), total = rows.reduce((a, r) => a + r.slip.total, 0), tahan = rows.filter((r) => !r.dibayar && r.hitung.peringatan?.some((p) => p.blokir)).length;
  const belum = rows.filter((r) => !r.dibayar), dibayar = rows.length - belum.length;
  const gajiKosong = belum.filter((r) => r.hitung.peringatan?.some((p) => p.teks === GAJI_POKOK_KOSONG)).length;
  return (
    <>
      <div className="gh-top">
        <Link href={`/hris/penggajian?periode=${periode}`} className="gh-btn kecil" aria-label="Kembali ke Payroll"><i className="ti ti-arrow-left" /></Link>
        <div><h1>{h?.nama ?? NAMA_TANPA_SLIP}</h1><p>{h && `${tgl(h.awal)} – ${tgl(h.akhir)} · `}{rows.length} karyawan · {rp(total)} · {terkunci ? "Sudah Bayar" : dibayar ? `${dibayar} dari ${rows.length} dibayar` : "Siap Bayar"}</p></div>
        <div className="gh-kanan"><AksiKelompok periode={periode} grup={grup} terkunci={terkunci || !kelola} pajak={rows.some((r) => r.hitung.pph)} />
          {!terkunci && <Link className="gh-btn hijau" href={`/hris/penggajian/rekap?periode=${periode}&pilih=${belum.map((r) => r.employeeId).join(",")}`}><i className="ti ti-cash" /> Bayar kelompok ini</Link>}</div>
      </div>
      {tahan > 0 && <div className="gh-pesan m"><i className="ti ti-alert-triangle" /> <span>{tahan} slip perlu diperiksa sebelum bisa dibayar.</span></div>}
      {gajiKosong > 0 && <div className="gh-pesan"><i className="ti ti-alert-triangle" /> <span>{gajiKosong} karyawan gaji pokoknya masih Rp 0. {kelola ? "Isi dulu di data karyawan, lalu Generate Payroll ulang." : "Tanyakan dulu ke HR sebelum dibayar."}</span></div>}
      <KelompokSlip rows={rows} periode={periode} khusus={false} terkunci={terkunci} kelola={kelola} />
    </>
  );
}
