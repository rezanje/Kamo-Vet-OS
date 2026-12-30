import Link from "next/link";
import { bolehKelolaPayroll } from "@/lib/master-guard";
import { readCompleteList } from "@/lib/checked-list";
import { bacaPayrollConfig } from "@/lib/penggajian/config";
import { createClient } from "@/lib/supabase/server";
import { bacaKaryawanAktif, bacaProfil, bacaSlipKaryawan, bacaSlipMaster } from "../data";
import { TanpaAkses } from "../TanpaAkses";
import { DaftarSlip } from "./DaftarSlip";
import { TabBpjs } from "./TabBpjs";
import { TabLembur } from "./TabLembur";
import { TabCuti, TabPajak, TabPembulatan, TabPesangon } from "./TabSederhana";
import { TabProrata } from "./TabProrata";
import { TabThr } from "./TabThr";

const TAB = [["slip", "Slip Gaji"], ["thr", "THR"], ["cuti", "Tunjangan Cuti"], ["lembur", "Lembur"], ["prorata", "Pro Rata"], ["pajak", "Pajak"], ["bpjs", "BPJS"], ["rekening", "Rekening Perusahaan"], ["pembulatan", "Pembulatan"], ["pesangon", "Pesangon"]] as const;

export default async function PengaturanPayrollPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: t } = await searchParams;
  if (!await bolehKelolaPayroll()) return <TanpaAkses pesan="Pengaturan slip gaji hanya bisa dibuka Owner." />;
  const tab = TAB.find(([k]) => k === t)?.[0] ?? "slip";
  const s = await createClient();
  const [config, karyawan] = await Promise.all([bacaPayrollConfig(s), bacaKaryawanAktif(s)]);
  const orang = karyawan.map((k) => ({ id: k.id, nama: k.nama, jabatan: k.jabatan, departemen: k.departemen, masuk: k.tgl_masuk }));
  let isi: React.ReactNode;
  if (tab === "slip") {
    const [slip, kaitan] = await Promise.all([bacaSlipMaster(s), bacaSlipKaryawan(s)]);
    isi = <DaftarSlip slip={slip.map((x) => ({ ...x, orang: kaitan.filter((k) => k.template_id === x.id).length }))} tanpaSlip={karyawan.filter((k) => !kaitan.some((x) => x.id === k.id)).length} />;
  } else if (tab === "thr") isi = <TabThr awal={config.thr ?? null} orang={orang} />;
  else if (tab === "cuti") isi = <TabCuti awal={config.tunjangan_cuti ?? null} />;
  else if (tab === "lembur") isi = <TabLembur awal={config.lembur ?? null} orang={orang} />;
  else if (tab === "prorata") {
    const { data, error } = await s.from("payroll_salary_changes").select("id, employee_id, berlaku, gaji_lama").order("berlaku", { ascending: false }).limit(50);
    if (error) throw new Error(error.message);
    isi = <TabProrata awal={config.prorata ?? null} orang={orang} perubahan={(data ?? []).map((x) => ({ id: x.id, employeeId: x.employee_id, berlaku: x.berlaku, gajiLama: Number(x.gaji_lama) }))} />;
  } else if (tab === "pajak" || tab === "bpjs") {
    const [akun, profil] = await Promise.all([
      readCompleteList<{ id: string; code: string; name: string }>((a, b) => s.from("coa_accounts").select("id, code, name", { count: "exact" }).eq("is_header", false).eq("is_active", true).or("code.like.3%,code.like.7%").order("code").range(a, b), "Bagan akun", { maxRows: null }),
      bacaProfil(s),
    ]);
    const per = new Map(profil.map((p) => [p.id, p]));
    isi = tab === "pajak" ? <TabPajak awal={config.pajak ?? null} akun={akun} tanpaPtkp={orang.filter((o) => !per.get(o.id)?.ptkp && !per.get(o.id)?.wp_luar_negeri).map((o) => o.nama)} />
      : <TabBpjs awal={config.bpjs ?? null} akun={akun} orang={orang} pengali={profil.filter((p) => p.bpjs_ump_provinsi || p.bpjs_basis_lain).map((p) => ({ employeeId: p.id, provinsi: p.bpjs_ump_provinsi ?? "", basisLain: p.bpjs_basis_lain ?? "" }))} />;
  } else if (tab === "rekening") {
    const { data, error } = await s.from("cash_accounts").select("id, nama, jenis, no_rekening, coa_code").eq("is_active", true).order("jenis").order("nama");
    if (error) throw new Error(error.message);
    isi = <>
      <p className="gh-sub">Rekening yang bisa dipilih saat membayar gaji. Datanya satu dengan menu Kas &amp; Bank.</p>
      <div className="gh-ringkas">{(data ?? []).map((r) => <div key={r.id}><span>{r.jenis}</span><b style={{ fontSize: 15 }}>{r.nama}</b><span>{r.no_rekening || "Tanpa nomor rekening"}</span><span>Akun {r.coa_code}</span></div>)}</div>
      {!data?.length && <div className="gh-kosong"><i className="ti ti-building-bank" />Belum ada rekening aktif.</div>}
      <Link className="gh-btn garis" href="/kas-bank/rekening"><i className="ti ti-plus" /> Tambah Rekening</Link>
    </>;
  } else if (tab === "pembulatan") isi = <TabPembulatan awal={config.pembulatan ?? null} />;
  else isi = <TabPesangon awal={config.pesangon ?? null} orang={orang} />;
  return (
    <>
      <div className="gh-top"><Link href="/hris/penggajian" className="gh-btn kecil" aria-label="Kembali ke Payroll"><i className="ti ti-arrow-left" /></Link><h1>Payroll</h1></div>
      <nav className="gh-tabs" aria-label="Pengaturan payroll">{TAB.map(([k, l]) => <Link key={k} href={`/hris/penggajian/pengaturan?tab=${k}`} className={`gh-tab${k === tab ? " aktif" : ""}`} aria-current={k === tab ? "page" : undefined}>{l}</Link>)}</nav>
      <div key={tab}>{isi}</div>
    </>
  );
}
