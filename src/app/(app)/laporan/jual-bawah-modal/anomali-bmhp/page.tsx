import Link from "next/link";
import { KartuAngka, LaporanPage, TabelKosong } from "@/components/LaporanPage";
import {
  HARI_MAKS_ANOMALI_BMHP, KETERANGAN_PENANDA, OPSI_PERSEN_HPP, adalahRugi, bacaFilterAnomali, ringkasAnomali, teksKomponen, warnaPersen,
  type BarisAnomali, type RingkasanKelompok,
} from "@/lib/anomali-bmhp";
import { HALAMAN_ANOMALI_BMHP, muatAnomaliBmhp, periksaAksesAnomaliBmhp } from "@/lib/anomali-bmhp-server";
import { HALAMAN_BAWAH_MODAL, muatCabangLaporan, rentangBawahModal } from "@/lib/jual-bawah-modal-server";
import { laporanDiminta } from "@/lib/report-gate";
import { hrefInvoiceKlinik } from "@/lib/tautan-dokumen";
import { createClient } from "@/lib/supabase/server";

const rp = (n: number) => "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");
const pct = (n: number) => `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
type Sp = { dari?: string; sampai?: string; cabang?: string; min?: string; vaksin?: string; kelompok?: string };

function TabelRingkas({ judul, kolom, baris }: { judul: string; kolom: string; baris: RingkasanKelompok[] }) {
  return (
    <div className="crm-sec" style={{ marginBottom: 0, flex: "1 1 300px", minWidth: 280 }}>
      <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>{judul}</div>
      <table className="tbl" style={{ width: "100%" }}>
        <thead><tr><th>{kolom}</th><th style={{ textAlign: "right" }}>Baris</th><th style={{ textAlign: "right" }}>Total HPP</th><th style={{ textAlign: "right" }}>% HPP</th></tr></thead>
        <tbody>
          {baris.map((b) => <tr key={b.nama}>
            <td style={{ fontSize: 11 }}>{b.nama}</td><td style={{ textAlign: "right", fontSize: 11 }}>{b.baris}</td>
            <td style={{ textAlign: "right", fontSize: 11 }}>{rp(b.totalHpp)}</td><td style={{ textAlign: "right", fontSize: 11 }}>{pct(b.persen)}</td>
          </tr>)}
          {baris.length === 0 && <TabelKosong kolom={4} pesan="Tidak ada data." />}
        </tbody>
      </table>
    </div>
  );
}

function BarisTabel({ b }: { b: BarisAnomali }) {
  const warna = warnaPersen(b.persen);
  return (
    <tr data-anomali-bmhp-row>
      <td style={{ fontSize: 11, whiteSpace: "nowrap" }}>{b.tanggal}</td>
      <td style={{ fontSize: 11 }}><Link href={hrefInvoiceKlinik(b.visitId, b.invoiceId)}>{b.invoiceNo}</Link></td>
      <td style={{ fontSize: 11 }}>{b.cabang}</td>
      <td style={{ fontSize: 11 }}>
        {b.item}
        {b.penanda.length > 0 && <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
          {b.penanda.map((p, i) => <span key={`${p.kode}:${i}`} title={`${p.detail} — dugaan, bukan kesimpulan salah`}
            style={{ fontSize: 9.5, background: "#eef2ff", color: "#3730a3", borderRadius: 8, padding: "1px 7px" }}>{p.label}</span>)}
        </div>}
      </td>
      <td style={{ textAlign: "right", fontSize: 11 }}>{b.qty}</td>
      <td style={{ textAlign: "right", fontSize: 11 }}>{rp(b.harga)}</td>
      <td style={{ textAlign: "right", fontSize: 11 }}>{rp(b.totalJual)}</td>
      <td style={{ textAlign: "right", fontSize: 11 }}>{rp(b.hpp)}</td>
      <td style={{ textAlign: "right", fontSize: 11, fontWeight: 700, background: warna?.latar, color: warna?.teks }}>{pct(b.persen)}{adalahRugi(b) ? " ▲" : ""}</td>
      <td style={{ fontSize: 11 }}>{b.dokter}</td>
      <td style={{ fontSize: 11 }}>
        {b.terbesar ? <>{b.terbesar.nama} <span style={{ color: "var(--td)" }}>({pct(b.terbesar.porsi)})</span></> : "-"}
        <details style={{ marginTop: 3 }}>
          <summary style={{ cursor: "pointer", fontSize: 10, color: "#2563eb" }}>{b.komponen.length} komponen</summary>
          <ul style={{ margin: "4px 0 0", paddingLeft: 14, fontSize: 10.5 }}>
            {b.komponen.map((k, i) => <li key={`${k.itemId ?? k.nama}:${i}`}>{teksKomponen(k)}</li>)}
          </ul>
          {b.penanda.length > 0 && <ul style={{ margin: "4px 0 0", paddingLeft: 14, fontSize: 10.5, color: "#3730a3" }}>
            {b.penanda.map((p, i) => <li key={`${p.kode}:d:${i}`}>{p.label}: {p.detail}</li>)}
          </ul>}
        </details>
      </td>
    </tr>
  );
}

export default async function AnomaliBmhpPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (!(await periksaAksesAnomaliBmhp(supabase))) {
    return <div className="p2ban" role="alert">Halaman ini belum diizinkan untuk akun Anda. Minta Owner mencentangnya di Akses Grup (hanya Owner, Admin, Admin Umum, dan Finance).</div>;
  }
  const siap = laporanDiminta(sp);
  const { dari, sampai } = rentangBawahModal(sp);
  const filter = bacaFilterAnomali(sp);
  let cabangOpsi: { id: string; name: string }[] = [];
  let galat = "";
  try { cabangOpsi = await muatCabangLaporan(supabase); } catch (e) { galat = e instanceof Error ? e.message : "Pilihan cabang belum dapat dimuat."; }
  const cabang = cabangOpsi.some((c) => c.id === sp.cabang) ? String(sp.cabang) : "";
  let baris: BarisAnomali[] = [];
  let totalBmhp = 0;
  if (siap && !galat) {
    try { const hasil = await muatAnomaliBmhp(supabase, dari, sampai, cabang, filter); baris = hasil.baris; totalBmhp = hasil.totalBarisBmhp; }
    catch (e) { galat = e instanceof Error ? e.message : "Laporan belum dapat dimuat."; }
  }
  const ringkas = ringkasAnomali(baris);
  const unduh = `${HALAMAN_ANOMALI_BMHP}/unduh?${new URLSearchParams({
    dari, sampai, cabang, min: String(filter.persenMin), vaksin: filter.denganVaksin ? "1" : "", kelompok: filter.kelompok,
  })}`;
  return (
    <LaporanPage
      siap={siap} unduhTampilan={false}
      aksi={<Link className="btn-def" href={HALAMAN_BAWAH_MODAL} data-tautan-bawah-modal><i className="ti ti-discount-2" /> Penjualan di Bawah Modal (Obral)</Link>}
      icon="ti-alert-triangle" title="ANOMALI BMHP"
      desc="Baris invoice klinik yang HPP BMHP-nya (dari komponen bahan) mendekati atau melebihi harga jual. Invoice aktif saja; % HPP = HPP baris / (qty x harga satuan, sebelum diskon)."
      filter={<>
        <div><label className="flab">Dari tanggal</label><input className="fi" type="date" name="dari" defaultValue={dari} /></div>
        <div><label className="flab">Sampai tanggal</label><input className="fi" type="date" name="sampai" defaultValue={sampai} /></div>
        <div><label className="flab">Cabang</label>
          <select className="fi" name="cabang" defaultValue={cabang}><option value="">Semua cabang</option>
            {cabangOpsi.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div><label className="flab">Minimal % HPP</label>
          <select className="fi" name="min" defaultValue={String(filter.persenMin)}>
            {OPSI_PERSEN_HPP.map((n) => <option key={n} value={n}>{n}%</option>)}</select></div>
        <div><label className="flab">Kelompok</label>
          <select className="fi" name="kelompok" defaultValue={filter.kelompok}>
            <option value="semua">Semua baris</option><option value="rugi">Hanya rugi: HPP ≥ harga</option></select></div>
        <label style={{ fontSize: 12, display: "flex", gap: 5, alignItems: "center", paddingBottom: 8 }}>
          <input type="checkbox" name="vaksin" value="1" defaultChecked={filter.denganVaksin} /> Sertakan vaksin</label>
        <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
      </>}
      ringkasan={siap && !galat ? <>
        <KartuAngka items={[
          { label: "Baris anomali", nilai: ringkas.baris.toLocaleString("id-ID") },
          { label: "Total jual", nilai: rp(ringkas.totalJual) },
          { label: "Total HPP BMHP", nilai: rp(ringkas.totalHpp), warna: "#b91c1c" },
          { label: "% HPP rata-rata", nilai: pct(ringkas.persenRata) },
          { label: "Semua baris BMHP periode", nilai: totalBmhp.toLocaleString("id-ID") },
        ]} />
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
          <TabelRingkas judul="Per cabang (10 teratas)" kolom="Cabang" baris={ringkas.perCabang} />
          <TabelRingkas judul="Per dokter pelaksana (10 teratas)" kolom="Dokter" baris={ringkas.perDokter} />
          <TabelRingkas judul="Per item (10 teratas)" kolom="Item" baris={ringkas.perItem} />
        </div>
      </> : undefined}
    >
      {galat ? <div className="p2ban" role="alert" style={{ color: "#b91c1c" }}>{galat}</div> : <div className="crm-sec" style={{ marginBottom: 0 }}>
        <div className="no-print" style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
          <div style={{ fontSize: 10.5, color: "var(--tm)", maxWidth: 760 }}>
            {KETERANGAN_PENANDA} Rentang maksimal {HARI_MAKS_ANOMALI_BMHP} hari. ▲ = HPP ≥ harga jual.
          </div>
          <Link className="btn-def" href={unduh}><i className="ti ti-file-spreadsheet" /> Unduh Excel ({baris.length} baris)</Link>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1180, width: "100%" }}>
            <thead><tr>
              <th>Tanggal</th><th>No. Invoice</th><th>Cabang</th><th>Item</th><th style={{ textAlign: "right" }}>Qty</th>
              <th style={{ textAlign: "right" }}>Harga satuan</th><th style={{ textAlign: "right" }}>Total jual</th><th style={{ textAlign: "right" }}>HPP BMHP</th>
              <th style={{ textAlign: "right" }}>% HPP</th><th>Dokter pelaksana</th><th>Komponen terbesar</th>
            </tr></thead>
            <tbody>
              {baris.map((b) => <BarisTabel key={b.id} b={b} />)}
              {baris.length === 0 && <TabelKosong kolom={11} pesan="Tidak ada baris BMHP yang memenuhi filter pada rentang ini." />}
            </tbody>
          </table>
        </div>
      </div>}
    </LaporanPage>
  );
}
