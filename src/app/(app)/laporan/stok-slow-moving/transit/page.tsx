import Link from "next/link";
import { KartuAngka, LaporanPage, TabelKosong } from "@/components/LaporanPage";
import { Definisi } from "@/components/StokLaporanBagian";
import { klasifikasiGalatLaporan } from "@/lib/laporan-galat";
import { laporanDiminta } from "@/lib/report-gate";
import { muatCabangTransit, muatTransit, periksaAksesTransit } from "@/lib/stok-transit-server";
import {
  BATAS_KUNING_JAM, BATAS_MERAH_JAM, OPSI_STATUS, OPSI_UMUR, bacaFilterTransit, ringkasTransit, saringTransit,
  type BarisTransit, type Bucket, type ItemTransit, type Lokasi,
} from "@/lib/stok-transit";
import { createClient } from "@/lib/supabase/server";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const qty = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });
const waktu = (iso: string) => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const tanggal = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

const WARNA: Record<Bucket, { latar: string; teks: string; label: string }> = {
  baru: { latar: "transparent", teks: "inherit", label: "" },
  lewat1: { latar: "#fffbeb", teks: "#b45309", label: "lebih dari 1 hari" },
  lewat3: { latar: "#fef2f2", teks: "#b91c1c", label: "lebih dari 3 hari" },
};
const sel = { fontSize: 11 } as const;
const kanan = { ...sel, textAlign: "right" as const };

function Tempat({ l }: { l: Lokasi }) {
  return <>
    <div style={{ fontWeight: 600 }}>{l.gudang ?? l.cabang ?? "—"}</div>
    {l.gudang && l.cabang && <div style={{ fontSize: 10, color: "var(--tm)" }}>{l.cabang}</div>}
  </>;
}

function BarisDokumen({ b, kolomNilai }: { b: BarisTransit; kolomNilai: number }) {
  const w = WARNA[b.bucket];
  return (
    <>
      <tr data-transit-row data-bucket={b.bucket} style={{ background: "#f8fafc" }}>
        <td style={{ ...sel, whiteSpace: "nowrap" }}>
          <span data-umur style={{ background: w.latar, color: w.teks, fontWeight: 800, borderRadius: 8, padding: "2px 8px", border: b.bucket === "baru" ? "1px solid #e2e8f0" : `1px solid ${w.teks}` }}
            title={w.label || "kurang dari 1 hari"}>
            {b.umurHari > 0 ? `${b.umurHari} hari` : "< 1 hari"}
          </span>
        </td>
        <td style={sel}>{b.jenis === "pemindahan" ? "Pemindahan Barang" : "Permintaan Barang"}</td>
        <td style={{ ...sel, fontWeight: 700 }}><Link href={b.href} style={{ color: "var(--ac)" }}>{b.nomor}</Link></td>
        <td style={{ ...sel, whiteSpace: "nowrap" }}>
          {waktu(b.dikirimPada)}
          {b.tanggalDokumen && b.tanggalDokumen !== b.dikirimPada.slice(0, 10) && <div style={{ fontSize: 9.5, color: "var(--tm)" }}>tanggal dokumen {tanggal(b.tanggalDokumen)}</div>}
        </td>
        <td style={sel}><Tempat l={b.asal} /></td>
        <td style={sel}><Tempat l={b.tujuan} /></td>
        <td style={sel}>
          {b.status}
          {b.statusTidakSinkron && <div style={{ fontSize: 9.5, color: "#b91c1c" }}>sisa 0 — status belum sinkron, cek dokumennya</div>}
        </td>
        <td style={sel}>{b.pengirim ?? "—"}</td>
        <td style={kanan}>{b.jumlahItemSisa} dari {b.jumlahItemDokumen}</td>
        <td style={{ ...kanan, fontWeight: 700 }}>{qty(b.totalSisa)}</td>
        <td style={{ ...kanan, fontWeight: 700 }}>{b.nilai > 0 || b.nilaiLengkap ? rp(b.nilai) : "—"}{!b.nilaiLengkap && b.nilai > 0 ? "*" : ""}</td>
      </tr>
      <tr data-transit-item-row>
        <td colSpan={kolomNilai} style={{ paddingLeft: 24, paddingBottom: 10 }}>
          <table className="tbl" data-transit-item style={{ width: "100%", maxWidth: 820, margin: "2px 0 4px" }}>
            <thead><tr>
              <th>Kode</th><th>Barang</th><th style={{ textAlign: "right" }}>Dikirim</th><th style={{ textAlign: "right" }}>Diterima</th>
              <th style={{ textAlign: "right" }}>Sisa di transit</th><th>Satuan</th><th style={{ textAlign: "right" }}>Nilai (HPP saat kirim)</th>
            </tr></thead>
            <tbody>
              {b.item.map((i: ItemTransit, n) => <tr key={`${i.itemId ?? "x"}:${n}`}>
                <td style={{ ...sel, fontFamily: "var(--mono, monospace)", fontSize: 10, color: "var(--tm)" }}>{i.kode ?? "—"}</td>
                <td style={sel}>{i.nama}</td>
                <td style={kanan}>{qty(i.dikirim)}</td>
                <td style={kanan}>{qty(i.diterima)}</td>
                <td style={{ ...kanan, fontWeight: 700 }}>{qty(i.sisa)}</td>
                <td style={sel}>{i.satuan || "—"}</td>
                <td style={kanan} title={i.nilai === null ? "HPP saat kirim tidak ditemukan di catatan stok; tidak diperkirakan" : undefined}>{i.nilai === null ? "—" : rp(i.nilai)}</td>
              </tr>)}
              {b.item.length === 0 && <TabelKosong kolom={7} pesan="Tidak ada barang tersisa pada dokumen ini." />}
            </tbody>
          </table>
        </td>
      </tr>
    </>
  );
}

export default async function StokTransitPage({ searchParams }: {
  searchParams: Promise<{ umur?: string; asal?: string; tujuan?: string; status?: string; jenis?: string; tampil?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  if (!(await periksaAksesTransit(supabase))) {
    return <div className="p2ban" role="alert">Halaman ini belum diizinkan untuk akun Anda. Minta Owner mencentangnya di Akses Grup (hanya Owner, Admin, Admin Umum, dan Finance).</div>;
  }
  const siap = laporanDiminta(sp);
  const filter = bacaFilterTransit(sp);

  let cabang: { id: string; name: string }[] = [];
  let galat = "";
  try { cabang = await muatCabangTransit(supabase); } catch (e) { galat = klasifikasiGalatLaporan(e).pesan; }

  let semua: BarisTransit[] = [];
  if (siap && !galat) {
    try { semua = await muatTransit(supabase); } catch (e) { galat = klasifikasiGalatLaporan(e).pesan; }
  }
  const baris = saringTransit(semua, filter);
  const ringkas = ringkasTransit(baris);
  const seluruh = ringkasTransit(semua);
  const KOLOM = 11;

  return (
    <LaporanPage
      siap={siap} unduhTampilan={false}
      icon="ti-truck-delivery" title="STOK TRANSIT"
      desc="Barang yang sudah keluar dari gudang asal tetapi belum diterima gudang tujuan (Pemindahan Barang dan Permintaan Barang), lengkap dengan umur, asal, tujuan, barang, dan nilai HPP."
      aksi={<>
        <Link className="btn-def" href="/pos/pemindahan"><i className="ti ti-transfer" /> Pemindahan Barang</Link>
        <Link className="btn-def" href="/pos/permintaan"><i className="ti ti-clipboard-text" /> Permintaan Barang</Link>
      </>}
      filter={<>
        <div><label className="flab">Umur kiriman</label>
          <select className="fi" name="umur" defaultValue={String(filter.umurMin)}>
            {OPSI_UMUR.map((n) => <option key={n} value={n}>{n === 0 ? "Semua umur" : `Lebih dari ${n} hari`}</option>)}</select></div>
        <div><label className="flab">Asal (cabang)</label>
          <select className="fi" name="asal" defaultValue={filter.asal}><option value="">Semua asal</option>
            {cabang.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div><label className="flab">Tujuan (cabang)</label>
          <select className="fi" name="tujuan" defaultValue={filter.tujuan}><option value="">Semua tujuan</option>
            {cabang.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div><label className="flab">Jenis</label>
          <select className="fi" name="jenis" defaultValue={filter.jenis}>
            <option value="">Semua</option><option value="pemindahan">Pemindahan Barang</option><option value="permintaan">Permintaan Barang</option></select></div>
        <div><label className="flab">Status</label>
          <select className="fi" name="status" defaultValue={filter.status}><option value="">Semua</option>
            {OPSI_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
        <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
      </>}
      ringkasan={!galat ? <>
        <KartuAngka items={[
          { label: "Kiriman transit", nilai: `${ringkas.jumlah.toLocaleString("id-ID")} kiriman` },
          { label: "Lebih dari 1 hari", nilai: `${ringkas.lebih1.toLocaleString("id-ID")} kiriman`, warna: ringkas.lebih1 ? "#b45309" : "#15803d" },
          { label: "Lebih dari 3 hari", nilai: `${ringkas.lebih3.toLocaleString("id-ID")} kiriman`, warna: ringkas.lebih3 ? "#b91c1c" : "#15803d" },
          { label: "Total sisa qty", nilai: qty(ringkas.totalSisa) },
          { label: "Total nilai (HPP saat kirim)", nilai: rp(ringkas.totalNilai) },
        ]} />
        <div data-transit-seluruh style={{ fontSize: 10.5, color: "var(--tm)", marginTop: 6 }}>
          Angka di atas mengikuti saringan. Seluruh transit saat ini: {seluruh.jumlah.toLocaleString("id-ID")} kiriman, {seluruh.lebih1.toLocaleString("id-ID")} di antaranya lebih dari 1 hari.
          {ringkas.barisTanpaHpp > 0 && <span style={{ color: "#b45309" }}> {ringkas.barisTanpaHpp} baris barang tidak punya catatan HPP kirim, jadi nilainya tidak dihitung (tanda *).</span>}
        </div>
      </> : undefined}
    >
      {galat ? <div className="p2ban" role="alert" style={{ color: "#b91c1c" }}>{galat} <a href="">Muat ulang</a></div> : <>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1100, width: "100%" }}>
            <thead><tr>
              <th>Umur</th><th>Jenis</th><th>Nomor</th><th>Dikirim</th><th>Dari</th><th>Ke</th><th>Status</th><th>Dikirim oleh</th>
              <th style={{ textAlign: "right" }}>Barang belum diterima</th><th style={{ textAlign: "right" }}>Sisa qty</th><th style={{ textAlign: "right" }}>Nilai HPP</th>
            </tr></thead>
            <tbody>
              {baris.map((b) => <BarisDokumen key={`${b.jenis}:${b.id}`} b={b} kolomNilai={KOLOM} />)}
              {baris.length === 0 && <TabelKosong kolom={KOLOM} pesan={semua.length === 0 ? "Tidak ada barang yang sedang di transit." : "Tidak ada kiriman transit yang cocok dengan saringan."} />}
            </tbody>
          </table>
        </div>
        <Definisi>
          Transit = barang yang sudah keluar dari gudang asal tetapi belum diterima gudang tujuan. Umur dihitung dari waktu kirim sebenarnya (bukan tanggal dokumen yang bisa dimundurkan):
          kuning bila lebih dari {BATAS_KUNING_JAM / 24} hari, merah bila lebih dari {BATAS_MERAH_JAM / 24} hari.
          Pemindahan Barang: sisa di transit = qty dikirim dikurangi semua Terima Barang atas dokumen itu (kiriman sebagian tetap tampil sampai sisanya diterima atau dibatalkan).
          Permintaan Barang berstatus Dikirim: seluruh qty kirim masih di transit; penerimaan cabang sekali jadi.
          Nilai = sisa × HPP saat barang keluar dari gudang asal (rata-rata tertimbang lapis biaya dokumen itu), bukan harga hari ini. Tanda * = sebagian barang tanpa catatan HPP kirim, tidak diperkirakan.
          Cakupan cabang mengikuti hak akses akun Anda.
        </Definisi>
      </>}
    </LaporanPage>
  );
}
