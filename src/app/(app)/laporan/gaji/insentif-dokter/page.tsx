import { LaporanPage, KartuAngka } from "@/components/LaporanPage";
import { formatPosMoney } from "@/lib/pos-money";
import { laporanDiminta } from "@/lib/report-gate";
import { CATATAN_OMSET_VXYZ, LABEL_TAMPIL, TAMPIL_INSENTIF } from "@/lib/insentif-dokter";
import { periksaAksesInsentifDokter } from "./akses";
import { bacaInsentif, type ParamInsentif } from "./data";
import { InsentifDetail } from "./InsentifDetail";

// Insentif Dokter (permintaan Mba Anisa, Finance, 1 Des 2026): rincian insentif per dokter dari penjualan.
// V/X/Y/Z = persen x omset per cabang; A/B = nominal tetap per item x qty. Hanya rincian, tanpa rekap per dokter.
// Data penggajian: OWNER dan FINANCE saja.

export default async function InsentifDokterPage({ searchParams }: { searchParams: Promise<ParamInsentif> }) {
  const akses = await periksaAksesInsentifDokter();
  if (!akses.ok) return <p role="alert">{akses.pesan}</p>;
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const d = await bacaInsentif(sp, siap);
  const paramUnduh = new URLSearchParams(Object.entries({
    dari: d.dari, sampai: d.sampai, cabang_id: d.cabangId, dokter: d.dokterId, tampilkan: d.tampilkan,
  }).filter(([, nilai]) => nilai)).toString();

  return (
    <LaporanPage
      siap={siap}
      unduhTampilan={false}
      icon="ti-stethoscope" title="INSENTIF DOKTER"
      desc="Rincian insentif dokter per transaksi: persen dari omset per cabang (kategori V/X/Y/Z) dan nominal tetap per item (kategori A/B)."
      filter={
        <>
          <div>
            <label className="flab">Dari tanggal</label>
            <input className="fi" type="date" name="dari" defaultValue={d.dari} />
          </div>
          <div>
            <label className="flab">Sampai tanggal</label>
            <input className="fi" type="date" name="sampai" defaultValue={d.sampai} />
          </div>
          <div style={{ minWidth: 170 }}>
            <label className="flab">Cabang</label>
            <select className="fi" name="cabang_id" defaultValue={d.cabangId}>
              <option value="">Semua cabang</option>
              {d.cabangOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 240 }}>
            <label className="flab">Dokter</label>
            <select className="fi" name="dokter" defaultValue={d.dokterId}>
              <option value="">Semua dokter berkategori</option>
              {d.dokterOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 170 }}>
            <label className="flab">Tampilkan</label>
            <select className="fi" name="tampilkan" defaultValue={d.tampilkan}>
              {TAMPIL_INSENTIF.map((t) => <option key={t} value={t}>{LABEL_TAMPIL[t]}</option>)}
            </select>
          </div>
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={d.hasil && (
        <KartuAngka items={[
          { label: "Total insentif (kelompok Ada insentif)", nilai: formatPosMoney(d.hasil.totalSemua), warna: "#15803d" },
          { label: "Dokter pada rincian", nilai: `${d.hasil.dokter.length} orang` },
        ]} />
      )}
    >
      <div className="no-print" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <span style={{ fontSize: 11, color: "var(--tm)" }}>Unduh rincian sesuai saringan di atas:</span>
        <a className="btn-def" style={{ fontSize: 11 }} href={`/laporan/gaji/insentif-dokter/unduh?${paramUnduh}`}>Excel</a>
        <a className="btn-def" style={{ fontSize: 11 }} href={`/laporan/gaji/insentif-dokter/cetak?${paramUnduh}`} target="_blank" rel="noreferrer">Cetak / PDF</a>
        <a className="btn-def" style={{ fontSize: 11 }} href={`/laporan/gaji/insentif-dokter/cetak?${paramUnduh}&versi=lengkap`} target="_blank" rel="noreferrer">Cetak versi lengkap (Finance)</a>
      </div>

      {d.pesanError && <div className="crm-sec" role="alert" style={{ marginBottom: 12, color: "#b91c1c", fontSize: 12 }}>{d.pesanError}</div>}
      {d.hasil && <InsentifDetail hasil={d.hasil} tampil={d.tampilkan} />}

      <div data-catatan-omset-vxyz role="note" style={{ fontSize: 11, color: "var(--tm)", marginTop: 8, fontWeight: 600 }}>{CATATAN_OMSET_VXYZ}.</div>
      <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8, lineHeight: 1.6 }}>
        Kategori V/X/Y/Z: insentif = persen × omset dokter di tiap cabang (jumlah netto penjualan peran Dokter ditambah baris tanpa pelaksana yang hanya
        punya isian Penjual dokter itu, diberi penanda &quot;Dihitung dari isian Penjual&quot;; kepala paket membawa nilai paket, isinya bernilai nol). Kategori A/B: nominal tetap per item × qty untuk item yang namanya
        ada di daftar (tanpa beda huruf besar/kecil dan spasi); isi paket bernilai nol tidak mendapat insentif. Baris tanpa pelaksana yang hanya punya isian Penjual dihitung untuk dokter A/B itu dan diberi penanda &quot;Dihitung dari isian Penjual&quot; (untuk V/X/Y/Z masuk omset cabang dokumennya). Retur dan refund mengurangi omset /
        membalik insentif baris asalnya. Tagihan klinik dihitung sejak tanggal terbit (akrual). Tiap baris dibulatkan ke rupiah. Total insentif hanya
        dari kelompok &quot;Ada insentif&quot;. Kategori dan nominal berasal dari Insentif_new.xlsx; perubahannya lewat pembaruan aplikasi.
      </div>
    </LaporanPage>
  );
}
