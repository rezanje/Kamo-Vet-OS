import Link from "next/link";
import { notFound } from "next/navigation";
import { readCompleteList } from "@/lib/checked-list";
import { bolehKelolaPayroll } from "@/lib/master-guard";
import { createClient } from "@/lib/supabase/server";
import { bacaKaryawanAktif, bacaSlipKaryawan, bacaSlipMaster } from "../../data";
import { TanpaAkses } from "../../TanpaAkses";
import { FormSlip, type KomponenPilihan } from "./FormSlip";
import type { ShiftPilihan } from "./TarifPerShift";

export default async function SlipFormPage({ searchParams }: { searchParams: Promise<{ id?: string; tipe?: string }> }) {
  const { id, tipe } = await searchParams;
  if (!await bolehKelolaPayroll()) return <TanpaAkses pesan="Pengaturan slip gaji hanya bisa dibuka Owner." />;
  const s = await createClient();
  const [slip, kaitan, karyawan, komponen, isi, cabang, shift] = await Promise.all([
    bacaSlipMaster(s), bacaSlipKaryawan(s), bacaKaryawanAktif(s),
    readCompleteList<KomponenPilihan>((a, b) => s.from("salary_components").select("id, nama, jenis:tipe, tipe:tipe_komponen, nominal, kena_pajak, aturan, is_active, calculation_basis, rate_percent", { count: "exact" }).order("nama").order("id").range(a, b), "Komponen gaji", { maxRows: null }),
    id ? readCompleteList<{ id: string; component_id: string; nominal: number | null; rate_percent: number | null }>((a, b) => s.from("payslip_template_components").select("id, component_id, nominal, rate_percent", { count: "exact" }).eq("template_id", id).order("id").range(a, b), "Isi slip", { maxRows: null }) : [],
    readCompleteList<{ id: string; name: string }>((a, b) => s.from("branches").select("id, name", { count: "exact" }).order("name").order("id").range(a, b), "Lokasi kantor", { maxRows: null }),
    readCompleteList<ShiftPilihan>((a, b) => s.from("work_shifts").select("id, nama, jam_masuk, jam_pulang, branch_id, is_active", { count: "exact" }).eq("is_libur", false).order("nama").order("id").range(a, b), "Shift", { maxRows: null }),
  ]);
  const ini = id ? slip.find((x) => x.id === id) : undefined;
  if (id && !ini) notFound();
  const namaSlip = new Map(slip.map((x) => [x.id, x.nama])), milik = new Map(kaitan.map((k) => [k.id, k.template_id]));
  return (
    <>
      <div className="gh-top"><Link href="/hris/penggajian/pengaturan" className="gh-btn kecil" aria-label="Kembali ke Atur Slip Gaji"><i className="ti ti-arrow-left" /></Link><h1>{ini ? "Ubah" : "Tambah"} Slip Gaji</h1></div>
      <FormSlip key={ini?.id ?? "baru"} cabang={cabang} shift={shift} komponen={komponen} awal={{
        id: ini?.id ?? null, nama: ini?.nama ?? "", periodeTipe: ini?.periode_tipe ?? (tipe === "tidak_tetap" ? "tidak_tetap" : "tetap"), jangka: "1_bulanan", tanggalMulai: ini?.tanggal_mulai ?? 1, cutoffHari: ini?.cutoff_hari ?? null, isiOtomatis: ini?.isi_otomatis ?? null,
        komponen: isi.map((x) => ({ id: x.component_id, nominal: x.nominal === null ? null : Number(x.nominal), rate: x.rate_percent === null ? null : Number(x.rate_percent) })), karyawan: ini ? kaitan.filter((k) => k.template_id === ini.id).map((k) => k.id) : [] }}
        karyawan={karyawan.map((k) => { const t = milik.get(k.id); return { id: k.id, nama: k.nama, jabatan: k.jabatan, slipLain: t && t !== ini?.id ? namaSlip.get(t) ?? "slip lain" : null }; })} />
    </>
  );
}
