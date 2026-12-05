import Link from "next/link";
import { PrintButton } from "@/components/PrintButton";
import { formatPosMoney } from "@/lib/pos-money";
import { laporanDiminta } from "@/lib/report-gate";
import { CATATAN_OMSET_VXYZ, LABEL_TAMPIL } from "@/lib/insentif-dokter";
import { susunLembarSemua } from "@/lib/insentif-dokter-lembar";
import { periksaAksesInsentifDokter } from "../akses";
import { bacaInsentif, type ParamInsentif } from "../data";
import { InsentifDetail } from "../InsentifDetail";
import { GAYA_LEMBAR_DOKTER, LembarDokterView } from "../LembarDokter";

// Cetak insentif dokter. Dua versi:
//  - Versi dokter (BAWAAN): A4 lanskap sesuai desain acuan Mba Anisa, satu lembar per dokter untuk dikirim ke dokter yang bersangkutan.
//  - Versi lengkap (Finance, ?versi=lengkap): tata letak lama (A4 lanskap) dengan semua baris, status, dan peringatan data.
// Keduanya memakai hasil hitungInsentifDokter yang sama, jadi total identik; yang berbeda hanya penyajian.

const gayaTombol = { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" as const };

function tautanVersi(sp: ParamInsentif, tambah: Record<string, string>): string {
  const q = new URLSearchParams();
  for (const k of ["dari", "sampai", "cabang_id", "dokter", "tampilkan", "rincian"] as const) if (sp[k]) q.set(k, sp[k]!);
  q.set("tampil", "1");
  for (const [k, v] of Object.entries(tambah)) { if (v) q.set(k, v); else q.delete(k); }
  return `/laporan/gaji/insentif-dokter/cetak?${q.toString()}`;
}

export default async function CetakInsentifDokterPage({ searchParams }: { searchParams: Promise<ParamInsentif> }) {
  const akses = await periksaAksesInsentifDokter();
  if (!akses.ok) return <p role="alert">{akses.pesan}</p>;
  const sp = await searchParams;
  const d = await bacaInsentif(sp, laporanDiminta({ ...sp, tampil: "1" }));

  if (sp.versi === "lengkap") {
    return (
      <div data-cetak-insentif style={{ background: "#fff", padding: 12 }}>
        <style>{"@page{size:A4 landscape;margin:10mm}@media print{.insentif-blok{break-inside:auto}.insentif-blok tr{break-inside:avoid}.insentif-blok thead{display:table-header-group}}"}</style>
        <div className="no-print" style={{ ...gayaTombol, marginBottom: 10 }}>
          <PrintButton label="Cetak / Simpan PDF" />
          <Link href={tautanVersi(sp, { versi: "" })} style={{ fontSize: 12 }}>Versi dokter (sederhana)</Link>
        </div>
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

  const { lembar, dilewati } = d.hasil
    ? susunLembarSemua(d.hasil, { rincian: sp.rincian, dokterDipilih: !!d.dokterId })
    : { lembar: [], dilewati: 0 };
  const sekarang = new Date();
  const adaNominal = lembar.some((l) => l.jenis === "nominal");
  return (
    <div data-cetak-insentif-dokter className="lembar-halaman">
      <style>{GAYA_LEMBAR_DOKTER}</style>
      <div className="no-print" style={{ maxWidth: "297mm", margin: "0 auto 10px" }}>
        <div style={gayaTombol}>
          <PrintButton label="Cetak" />
          <Link href={tautanVersi(sp, { versi: "lengkap" })} style={{ fontSize: 12 }}>Versi lengkap (Finance)</Link>
          {adaNominal && (
            <Link href={tautanVersi(sp, { rincian: sp.rincian === "1" ? "" : "1" })} style={{ fontSize: 12 }}>
              {sp.rincian === "1" ? "Sembunyikan rincian per transaksi" : "Tampilkan rincian per transaksi"}
            </Link>
          )}
        </div>
        <div style={{ fontSize: 11, color: "#4b5563", marginTop: 6 }}>
          Tips: di jendela cetak, matikan &quot;Headers and footers&quot; (Header dan footer) supaya alamat web dan nomor halaman peramban tidak ikut tercetak.
        </div>
        {dilewati > 0 && !d.dokterId && (
          <div style={{ fontSize: 11, color: "#4b5563", marginTop: 4 }}>{dilewati} dokter tanpa insentif pada periode ini tidak dicetak.</div>
        )}
      </div>
      {d.pesanError && <p role="alert" style={{ color: "#b91c1c" }}>{d.pesanError}</p>}
      {d.hasil && lembar.length === 0 && <div style={{ maxWidth: "297mm", margin: "0 auto", fontSize: 13 }}>Tidak ada dokter dengan insentif pada saringan ini.</div>}
      {lembar.map((l) => <LembarDokterView key={l.employeeId} l={l} dari={d.dari} sampai={d.sampai} dicetak={sekarang} />)}
    </div>
  );
}
