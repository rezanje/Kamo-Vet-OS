import { PrintButton } from "@/components/PrintButton";
import { formatPosMoney } from "@/lib/pos-money";
import { laporanDiminta } from "@/lib/report-gate";
import { CATATAN_OMSET_VXYZ, LABEL_TAMPIL } from "@/lib/insentif-dokter";
import { periksaAksesInsentifDokter } from "../akses";
import { bacaInsentif, type ParamInsentif } from "../data";
import { InsentifDetail } from "../InsentifDetail";

// Tampilan cetak (A4 landscape) untuk "Simpan sebagai PDF" dari dialog cetak peramban. Isi = layar (InsentifDetail).
export default async function CetakInsentifDokterPage({ searchParams }: { searchParams: Promise<ParamInsentif> }) {
  const akses = await periksaAksesInsentifDokter();
  if (!akses.ok) return <p role="alert">{akses.pesan}</p>;
  const sp = await searchParams;
  const d = await bacaInsentif(sp, laporanDiminta({ ...sp, tampil: "1" }));
  return (
    <div data-cetak-insentif style={{ background: "#fff", padding: 12 }}>
      <style>{"@page{size:A4 landscape;margin:10mm}@media print{.insentif-blok{break-inside:auto}.insentif-blok tr{break-inside:avoid}.insentif-blok thead{display:table-header-group}}"}</style>
      <div className="no-print" style={{ marginBottom: 10 }}><PrintButton label="Cetak / Simpan PDF" /></div>
      <h1 style={{ fontSize: 16, margin: "0 0 4px" }}>Laporan Insentif Dokter</h1>
      <div style={{ fontSize: 11, marginBottom: 8, lineHeight: 1.5 }}>
        <div>Periode: {d.dari} s/d {d.sampai} (tanggal WIB)</div>
        <div>Cabang: {d.cabangNama}</div>
        <div>Dokter: {d.dokterNama}</div>
        <div>Tampilkan: {LABEL_TAMPIL[d.tampilkan]}</div>
        {d.hasil && <div>Total insentif (kelompok Ada insentif): <b>{formatPosMoney(d.hasil.totalSemua)}</b></div>}
        <div data-catatan-omset-vxyz>Catatan: {CATATAN_OMSET_VXYZ}.</div>
      </div>
      {d.pesanError && <p role="alert" style={{ color: "#b91c1c" }}>{d.pesanError}</p>}
      {d.hasil && <InsentifDetail hasil={d.hasil} tampil={d.tampilkan} tautan={false} />}
    </div>
  );
}
