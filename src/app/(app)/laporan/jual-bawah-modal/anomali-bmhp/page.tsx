import Link from "next/link";
import { KartuAngka, LaporanPage, TabelKosong } from "@/components/LaporanPage";
import {
  BARIS_PER_HALAMAN, HARI_MAKS_ANOMALI_BMHP, ITEM_PER_HALAMAN, KETERANGAN_PENANDA, OPSI_PERSEN_HPP, OPSI_URUTAN_BMHP, adalahRugi, bacaFilterAnomali,
  bacaModeTampilan, potongHalaman, ringkasAnomali, ringkasPerItem, warnaPersen,
  type BarisAnomali, type RingkasItem, type RingkasanKelompok,
} from "@/lib/anomali-bmhp";
import { HALAMAN_ANOMALI_BMHP, muatAnomaliBmhp, periksaAksesAnomaliBmhp } from "@/lib/anomali-bmhp-server";
import { HALAMAN_BAWAH_MODAL, muatCabangLaporan, rentangBawahModal } from "@/lib/jual-bawah-modal-server";
import { laporanDiminta } from "@/lib/report-gate";
import { hrefInvoiceKlinik } from "@/lib/tautan-dokumen";
import { createClient } from "@/lib/supabase/server";

const rp = (n: number) => "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");
const pct = (n: number) => `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
type Sp = { dari?: string; sampai?: string; cabang?: string; min?: string; vaksin?: string; kelompok?: string; cari?: string; dokter?: string; urut?: string; mode?: string; hal?: string };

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

const sel = { fontSize: 11 } as const;

/** Daftar komponen selalu terbuka (tanpa lipatan): nama, qty, satuan, biaya, porsi. */
function TabelKomponen({ komponen }: { komponen: BarisAnomali["komponen"] }) {
  return (
    <table className="tbl" data-komponen-bmhp style={{ width: "100%", maxWidth: 760, margin: "2px 0 4px" }}>
      <thead><tr><th>Komponen BMHP</th><th style={{ textAlign: "right" }}>Qty</th><th>Satuan</th><th style={{ textAlign: "right" }}>Biaya</th><th style={{ textAlign: "right" }}>Porsi</th></tr></thead>
      <tbody>
        {komponen.map((k, i) => <tr key={`${k.itemId ?? k.nama}:${i}`}>
          <td style={sel}>{k.nama}</td><td style={{ ...sel, textAlign: "right" }}>{k.qty.toLocaleString("id-ID")}</td><td style={sel}>{k.satuan || "-"}</td>
          <td style={{ ...sel, textAlign: "right" }}>{rp(k.biaya)}</td><td style={{ ...sel, textAlign: "right" }}>{pct(k.porsi)}</td>
        </tr>)}
      </tbody>
    </table>
  );
}

function BarisTabel({ b }: { b: BarisAnomali }) {
  const warna = warnaPersen(b.persen);
  return (
    <>
      <tr data-anomali-bmhp-row style={{ background: "#f8fafc" }}>
        <td style={{ ...sel, whiteSpace: "nowrap" }}>{b.tanggal}</td>
        <td style={sel}><Link href={hrefInvoiceKlinik(b.visitId, b.invoiceId)}>{b.invoiceNo}</Link></td>
        <td style={sel}>{b.cabang}</td>
        <td style={{ ...sel, fontWeight: 700 }}>
          {b.item}
          {b.penanda.length > 0 && <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3, fontWeight: 400 }}>
            {b.penanda.map((p, i) => <span key={`${p.kode}:${i}`} title={`${p.detail} — dugaan, bukan kesimpulan salah`}
              style={{ fontSize: 9.5, background: "#eef2ff", color: "#3730a3", borderRadius: 8, padding: "1px 7px" }}>{p.label}</span>)}
          </div>}
        </td>
        <td style={sel}>{b.dokter}</td>
        <td style={{ ...sel, textAlign: "right" }}>{b.qty}</td>
        <td style={{ ...sel, textAlign: "right" }}>{rp(b.harga)}</td>
        <td style={{ ...sel, textAlign: "right" }}>{rp(b.totalJual)}</td>
        <td style={{ ...sel, textAlign: "right" }}>{rp(b.hpp)}</td>
        <td style={{ ...sel, textAlign: "right", fontWeight: 700, background: warna?.latar, color: warna?.teks }}>{pct(b.persen)}{adalahRugi(b) ? " ▲" : ""}</td>
      </tr>
      <tr data-anomali-bmhp-komponen>
        <td colSpan={10} style={{ paddingLeft: 24, paddingBottom: 10 }}>
          <TabelKomponen komponen={b.komponen} />
          {b.penanda.length > 0 && <ul style={{ margin: "2px 0 0", paddingLeft: 14, fontSize: 10.5, color: "#3730a3" }}>
            {b.penanda.map((p, i) => <li key={`${p.kode}:d:${i}`}>{p.label}: {p.detail}</li>)}
          </ul>}
        </td>
      </tr>
    </>
  );
}

function BarisItem({ r }: { r: RingkasItem }) {
  return (
    <>
      <tr data-rincian-item style={{ background: "#f8fafc" }}>
        <td style={{ ...sel, fontWeight: 700 }}>{r.item}</td>
        <td style={{ ...sel, textAlign: "right" }}>{r.jumlah}</td>
        <td style={{ ...sel, textAlign: "right" }}>{rp(r.rataHpp)}</td>
        <td style={{ ...sel, textAlign: "right" }}>{rp(r.minHpp)}</td>
        <td style={{ ...sel, textAlign: "right" }}>{rp(r.maxHpp)}</td>
        <td style={{ ...sel, textAlign: "right", fontWeight: 700 }}>{pct(r.rataPersen)}</td>
        <td style={{ ...sel, textAlign: "right" }}>{pct(r.minPersen)} – {pct(r.maxPersen)}</td>
        <td style={{ ...sel, whiteSpace: "nowrap" }}>{r.terakhir}</td>
      </tr>
      <tr data-rincian-item-komposisi>
        <td colSpan={8} style={{ paddingLeft: 24, paddingBottom: 10 }}>
          <table className="tbl" style={{ width: "100%", maxWidth: 760, margin: "2px 0 4px" }}>
            <thead><tr><th>Komponen lazim</th><th style={{ textAlign: "right" }}>Median qty per 1 qty baris</th><th>Satuan</th><th style={{ textAlign: "right" }}>Rata-rata biaya per 1 qty</th><th style={{ textAlign: "right" }}>Muncul di</th></tr></thead>
            <tbody>{r.komposisi.map((k) => <tr key={`${k.nama}:${k.satuan}`}>
              <td style={sel}>{k.nama}</td><td style={{ ...sel, textAlign: "right" }}>{k.medianQtyPerUnit.toLocaleString("id-ID")}</td><td style={sel}>{k.satuan || "-"}</td>
              <td style={{ ...sel, textAlign: "right" }}>{rp(k.rataBiayaPerUnit)}</td><td style={{ ...sel, textAlign: "right" }}>{k.muncul} dari {r.jumlah} baris</td>
            </tr>)}</tbody>
          </table>
        </td>
      </tr>
    </>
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
  const mode = bacaModeTampilan(sp.mode);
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
  const parameter = {
    dari, sampai, cabang, min: String(filter.persenMin), vaksin: filter.denganVaksin ? "1" : "0", kelompok: filter.kelompok,
    cari: filter.cari, dokter: filter.dokter, urut: filter.urut,
  };
  const unduh = `${HALAMAN_ANOMALI_BMHP}/unduh?${new URLSearchParams(parameter)}`;
  const item = mode === "item" ? ringkasPerItem(baris, filter.urut) : [];
  const potong = mode === "item"
    ? potongHalaman(item, Number(sp.hal), ITEM_PER_HALAMAN)
    : potongHalaman(baris, Number(sp.hal), BARIS_PER_HALAMAN);
  const tautanHalaman = (h: number) => `${HALAMAN_ANOMALI_BMHP}?${new URLSearchParams({ ...parameter, mode, tampil: "1", hal: String(h) })}`;
  const satuan = mode === "item" ? "item" : "baris";
  const total = mode === "item" ? item.length : baris.length;
  return (
    <LaporanPage
      siap={siap} unduhTampilan={false}
      aksi={<Link className="btn-def" href={HALAMAN_BAWAH_MODAL} data-tautan-bawah-modal><i className="ti ti-discount-2" /> Penjualan di Bawah Modal (Obral)</Link>}
      icon="ti-list-details" title="RINCIAN BMHP"
      desc="Semua tindakan/item klinik ber-BMHP beserta komponennya (nama, qty, satuan, biaya), supaya setiap BMHP bisa ditinjau. Invoice aktif saja; % HPP = HPP baris / (qty x harga satuan, sebelum diskon). Penanda anomali hanya sorotan."
      filter={<>
        <div><label className="flab">Dari tanggal</label><input className="fi" type="date" name="dari" defaultValue={dari} /></div>
        <div><label className="flab">Sampai tanggal</label><input className="fi" type="date" name="sampai" defaultValue={sampai} /></div>
        <div><label className="flab">Cabang</label>
          <select className="fi" name="cabang" defaultValue={cabang}><option value="">Semua cabang</option>
            {cabangOpsi.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div><label className="flab">Cari nama item</label><input className="fi" type="search" name="cari" defaultValue={filter.cari} placeholder="mis. kastrasi" maxLength={80} /></div>
        <div><label className="flab">Dokter</label><input className="fi" type="search" name="dokter" defaultValue={filter.dokter} placeholder="nama dokter" maxLength={80} /></div>
        <div><label className="flab">Minimal % HPP</label>
          <select className="fi" name="min" defaultValue={String(filter.persenMin)}>
            {OPSI_PERSEN_HPP.map((n) => <option key={n} value={n}>{n === 0 ? "Semua" : `${n}%`}</option>)}</select></div>
        <div><label className="flab">Kelompok</label>
          <select className="fi" name="kelompok" defaultValue={filter.kelompok}>
            <option value="semua">Semua baris</option><option value="rugi">Hanya HPP ≥ harga</option></select></div>
        <div><label className="flab">Vaksin</label>
          <select className="fi" name="vaksin" defaultValue={filter.denganVaksin ? "1" : "0"}>
            <option value="1">Sertakan vaksin</option><option value="0">Tanpa vaksin</option></select></div>
        <div><label className="flab">Urutkan</label>
          <select className="fi" name="urut" defaultValue={filter.urut}>
            {OPSI_URUTAN_BMHP.map((o) => <option key={o.nilai} value={o.nilai}>{o.label}</option>)}</select></div>
        <div><label className="flab">Tampilan</label>
          <select className="fi" name="mode" defaultValue={mode}>
            <option value="baris">Per baris nota</option><option value="item">Per item tindakan</option></select></div>
        <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
      </>}
      ringkasan={siap && !galat ? <>
        <KartuAngka items={[
          { label: "Baris BMHP (sesuai filter)", nilai: ringkas.baris.toLocaleString("id-ID") },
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
            {" "}Menampilkan {potong.dari.toLocaleString("id-ID")}–{potong.sampai.toLocaleString("id-ID")} dari {total.toLocaleString("id-ID")} {satuan} (Excel memuat semuanya).
          </div>
          <Link className="btn-def" href={unduh}><i className="ti ti-file-spreadsheet" /> Unduh Excel ({baris.length} baris)</Link>
        </div>
        <div style={{ overflowX: "auto" }}>
          {mode === "item" ? <table className="tbl" style={{ minWidth: 900, width: "100%" }}>
            <thead><tr>
              <th>Item tindakan</th><th style={{ textAlign: "right" }}>Jumlah baris</th><th style={{ textAlign: "right" }}>Rata-rata HPP</th>
              <th style={{ textAlign: "right" }}>HPP terendah</th><th style={{ textAlign: "right" }}>HPP tertinggi</th><th style={{ textAlign: "right" }}>Rata-rata % HPP</th>
              <th style={{ textAlign: "right" }}>Rentang % HPP</th><th>Terakhir</th>
            </tr></thead>
            <tbody>
              {(potong.isi as RingkasItem[]).map((r) => <BarisItem key={r.item.toLowerCase()} r={r} />)}
              {item.length === 0 && <TabelKosong kolom={8} pesan="Tidak ada baris BMHP yang memenuhi filter pada rentang ini." />}
            </tbody>
          </table> : <table className="tbl" style={{ minWidth: 1100, width: "100%" }}>
            <thead><tr>
              <th>Tanggal</th><th>No. Invoice</th><th>Cabang</th><th>Item</th><th>Dokter pelaksana</th><th style={{ textAlign: "right" }}>Qty</th>
              <th style={{ textAlign: "right" }}>Harga satuan</th><th style={{ textAlign: "right" }}>Total jual</th><th style={{ textAlign: "right" }}>HPP BMHP</th>
              <th style={{ textAlign: "right" }}>% HPP</th>
            </tr></thead>
            <tbody>
              {(potong.isi as BarisAnomali[]).map((b) => <BarisTabel key={b.id} b={b} />)}
              {baris.length === 0 && <TabelKosong kolom={10} pesan="Tidak ada baris BMHP yang memenuhi filter pada rentang ini." />}
            </tbody>
          </table>}
        </div>
        {potong.totalHalaman > 1 && <nav className="no-print" aria-label="Halaman" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "center", marginTop: 12, fontSize: 12 }}>
          {potong.halaman > 1 ? <Link className="btn-def" href={tautanHalaman(potong.halaman - 1)}>← Sebelumnya</Link> : <span />}
          <span>Halaman {potong.halaman} dari {potong.totalHalaman}</span>
          {potong.halaman < potong.totalHalaman ? <Link className="btn-def" href={tautanHalaman(potong.halaman + 1)}>Berikutnya →</Link> : <span />}
        </nav>}
      </div>}
    </LaporanPage>
  );
}
