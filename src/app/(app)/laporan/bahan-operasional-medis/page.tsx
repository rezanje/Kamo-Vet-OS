import Link from "next/link";
import { KartuAngka, LaporanPage, TabelKosong } from "@/components/LaporanPage";
import { BARIS_PER_HALAMAN, potongHalaman } from "@/lib/anomali-bmhp";
import { BOM_PATH, fmtJumlah, hariIniWib, rupiah } from "@/lib/bahan-operasional-medis";
import {
  LAPORAN_BOM_PATH, bacaFilterLaporanBom, rekonJurnalBom, ratakanDokumen, ringkasBom, saringBaris, type BomLapBaris, type FilterLaporanBom,
} from "@/lib/bahan-operasional-medis-laporan";
import { muatLaporanBom, muatOpsiLaporanBom, siapkanLaporanBom, type HasilLaporanBom, type OpsiLaporanBom } from "@/lib/bahan-operasional-medis-laporan-server";
import { laporanDiminta } from "@/lib/report-gate";

type Sp = Record<string, string | string[] | undefined>;
const sel = { fontSize: 11 } as const;
const kanan = { ...sel, textAlign: "right" } as const;
const NOTICE = { background: "#eff6ff", border: ".5px solid #bfdbfe", color: "#1e40af" } as const;
const PESAN = {
  login: "Sesi tidak ditemukan. Masuk lagi untuk membuka laporan ini.",
  akses: "Halaman ini belum diizinkan untuk akun Anda. Minta Owner mencentangnya di Akses Grup (laporan Penjualan di Bawah Modal).",
  peran: "Akun ini belum diizinkan melihat data Bahan Operasional Medis. Minta Owner mencentang peran Anda di Pengaturan Bahan Operasional Medis.",
} as const;

const gabung = (dasar: { id: string; name: string }[], tambahan: { id: string; name: string }[]) => {
  const m = new Map(dasar.map((x) => [x.id, x.name])); for (const t of tambahan) if (!m.has(t.id)) m.set(t.id, t.name);
  return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "id"));
};

function CekJurnal({ hasil, akun, f }: { hasil: HasilLaporanBom; akun: string; f: FilterLaporanBom }) {
  if (!hasil.jurnal) return hasil.galatJurnal ? <div className="p2ban" role="alert" data-bom-cek-jurnal style={{ color: "#b91c1c" }}>{hasil.galatJurnal}</div> : null;
  const r = rekonJurnalBom({ dokumen: hasil.dokumen, jurnal: hasil.jurnal });
  const bb = new URLSearchParams({ akun, dari: f.dari, sampai: f.sampai, ...(f.cabang ? { cabang: f.cabang } : {}), tampil: "1" });
  const baris: [string, number, boolean?][] = [
    ["Nilai dokumen periode (aktif + batal, menurut tanggal pakai)", r.nilaiDokumen],
    ["Jurnal Dr akun beban (sumber Bahan Operasional Medis)", r.jurnalDebet],
  ];
  return (
    <div className="crm-sec" data-bom-cek-jurnal style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>Cek dengan jurnal (akun {akun})</div>
      <table className="tbl" style={{ maxWidth: 760 }}>
        <tbody>
          {baris.map(([label, nilai]) => <tr key={label}><td style={sel}>{label}</td><td style={kanan}>{rupiah(nilai)}</td></tr>)}
          <tr data-bom-selisih style={{ background: r.cocok ? "#f0fdf4" : "#fef2f2" }}>
            <td style={{ ...sel, fontWeight: 700 }}>Selisih (dokumen − jurnal)</td>
            <td style={{ ...kanan, fontWeight: 700, color: r.cocok ? "#15803d" : "#b91c1c" }}>{r.cocok ? "Cocok (Rp 0)" : rupiah(r.selisih)}</td>
          </tr>
          <tr><td style={sel}>Pembalikan pembatalan di periode (jurnal Kr)</td><td style={kanan}>{rupiah(r.jurnalPembalikan)}</td></tr>
          <tr><td style={sel}>Beban bersih menurut jurnal (Dr − Kr)</td><td style={kanan}>{rupiah(r.jurnalBersih)}</td></tr>
          <tr><td style={sel}>Total nilai laporan (dokumen aktif)</td><td style={kanan}>{rupiah(r.nilaiAktif)}</td></tr>
          <tr data-bom-selisih-bersih><td style={sel}>Selisih bersih (laporan − jurnal)</td><td style={{ ...kanan, color: r.selisihBersih === 0 ? "#15803d" : "#b45309" }}>{r.selisihBersih === 0 ? "Rp 0" : rupiah(r.selisihBersih)}</td></tr>
          {r.jurnalLain !== 0 && <tr><td style={sel}>Jurnal lain ke akun yang sama (bukan Bahan Operasional Medis)</td><td style={kanan}>{rupiah(r.jurnalLain)}</td></tr>}
        </tbody>
      </table>
      <div style={{ fontSize: 10.5, color: "var(--tm)", marginTop: 6, maxWidth: 760 }}>
        Hanya baca. Memakai periode dan cabang yang dipilih; filter gudang, barang, pembuat, dan status tidak ikut. Pembatalan membuat jurnal balik bertanggal hari pembatalan,
        jadi dokumen yang dibatalkan di periode lain dari tanggal pakainya muncul sebagai selisih bersih, bukan selisih utama.
        {" "}<Link href={`/keuangan/buku-besar?${bb}`}>Buka Buku Besar akun {akun}</Link>
      </div>
    </div>
  );
}

function Rekap({ perBarang, perCabang, total, lihatNilai }: { perBarang: ReturnType<typeof ringkasBom>["perBarang"]; perCabang: ReturnType<typeof ringkasBom>["perCabang"]; total: ReturnType<typeof ringkasBom>; lihatNilai: boolean }) {
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
      <div className="crm-sec" data-bom-rekap-barang style={{ marginBottom: 0, flex: "2 1 420px", minWidth: 300 }}>
        <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>Rekap per barang</div>
        <table className="tbl" style={{ width: "100%" }}>
          <thead><tr><th>Barang</th><th>Kode</th><th style={{ textAlign: "right" }}>Jumlah</th><th>Satuan</th>{lihatNilai && <th style={{ textAlign: "right" }}>Nilai biaya</th>}</tr></thead>
          <tbody>
            {perBarang.map((b) => <tr key={b.item_id}><td style={sel}>{b.barang}</td><td style={sel}>{b.kode ?? "-"}</td><td style={kanan}>{fmtJumlah(b.qty)}</td><td style={sel}>{b.satuan}</td>{lihatNilai && <td style={kanan}>{rupiah(b.nilai)}</td>}</tr>)}
            {perBarang.length === 0 && <TabelKosong kolom={lihatNilai ? 5 : 4} pesan="Tidak ada pemakaian aktif pada filter ini." />}
          </tbody>
          {perBarang.length > 0 && <tfoot><tr data-bom-total-barang style={{ fontWeight: 700, background: "#f8fafc" }}><td style={sel} colSpan={4}>Total</td>{lihatNilai && <td style={kanan}>{rupiah(total.totalNilai)}</td>}</tr></tfoot>}
        </table>
      </div>
      <div className="crm-sec" data-bom-rekap-cabang style={{ marginBottom: 0, flex: "1 1 300px", minWidth: 280 }}>
        <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 6 }}>Rekap per cabang</div>
        <table className="tbl" style={{ width: "100%" }}>
          <thead><tr><th>Cabang</th><th style={{ textAlign: "right" }}>Dokumen</th><th style={{ textAlign: "right" }}>Baris</th>{lihatNilai && <th style={{ textAlign: "right" }}>Nilai biaya</th>}</tr></thead>
          <tbody>
            {perCabang.map((c) => <tr key={c.branch_id}><td style={sel}>{c.cabang}</td><td style={kanan}>{c.dokumen}</td><td style={kanan}>{c.baris}</td>{lihatNilai && <td style={kanan}>{rupiah(c.nilai)}</td>}</tr>)}
            {perCabang.length === 0 && <TabelKosong kolom={lihatNilai ? 4 : 3} pesan="Tidak ada pemakaian aktif pada filter ini." />}
          </tbody>
          {perCabang.length > 0 && <tfoot><tr data-bom-total-cabang style={{ fontWeight: 700, background: "#f8fafc" }}><td style={sel}>Total</td><td style={kanan}>{total.jumlahDokumen}</td><td style={kanan}>{total.jumlahBaris}</td>{lihatNilai && <td style={kanan}>{rupiah(total.totalNilai)}</td>}</tr></tfoot>}
        </table>
      </div>
    </div>
  );
}

function BarisRincian({ b, lihatNilai }: { b: BomLapBaris; lihatNilai: boolean }) {
  const batal = b.status === "batal";
  return (
    <tr data-bom-baris style={batal ? { opacity: 0.65 } : undefined}>
      <td style={{ ...sel, whiteSpace: "nowrap" }}>{b.tanggal}</td>
      <td style={{ ...sel, whiteSpace: "nowrap", textDecoration: batal ? "line-through" : undefined }}>{b.no_dok}</td>
      <td style={sel}>{b.cabang}</td><td style={sel}>{b.gudang}</td><td style={sel}>{b.barang}</td><td style={sel}>{b.kode ?? "-"}</td>
      <td style={kanan}>{fmtJumlah(b.qty)} {b.satuan}</td>
      {lihatNilai && <><td style={kanan}>{rupiah(b.hppSatuan)}</td><td style={kanan}>{rupiah(b.nilai)}</td></>}
      <td style={sel}>{b.pembuat}</td>
      <td style={{ ...sel, color: "var(--tm)" }}>{b.catatan || "-"}</td>
      <td style={sel}>{batal ? <span style={{ color: "#b91c1c" }}>Batal — {b.alasanBatal}{b.batalOleh ? ` (${b.batalOleh})` : ""}</span> : "Aktif"}</td>
    </tr>
  );
}

export default async function LaporanBahanOperasionalMedisPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  let akses;
  try { akses = await siapkanLaporanBom(); }
  catch (e) { return <div className="p2ban" role="alert" style={{ color: "#b91c1c" }}>{e instanceof Error ? e.message : "Laporan belum dapat dimuat. Coba lagi."}</div>; }
  if (!akses.ok) return <div className="p2ban" role="alert" data-bom-tolak={akses.alasan} style={akses.alasan === "peran" ? NOTICE : undefined}>{PESAN[akses.alasan]}</div>;

  const { supabase, lihatNilai, branches, setelan } = akses;
  const siap = laporanDiminta(sp);
  const f = bacaFilterLaporanBom(sp, hariIniWib());
  const cabangIds = branches.map((b) => b.id);
  const cabang = cabangIds.includes(f.cabang) ? f.cabang : "";
  const filter: FilterLaporanBom = { ...f, cabang };
  const opsi: OpsiLaporanBom = await muatOpsiLaporanBom(supabase, cabangIds);

  let hasil: HasilLaporanBom | null = null; let galat = "";
  if (siap) {
    try { hasil = await muatLaporanBom(supabase, filter, cabangIds, lihatNilai, setelan?.beban_code ? [setelan.beban_code] : []); }
    catch (e) { galat = e instanceof Error ? e.message : "Laporan belum dapat dimuat. Coba lagi."; }
  }
  const cabangNama = new Map(branches.map((b) => [b.id, b.name]));
  const semuaBaris = hasil ? ratakanDokumen(hasil.dokumen, cabangNama, hasil.gudang) : [];
  const baris = saringBaris(semuaBaris, filter);
  const ringkas = ringkasBom(baris);
  // Kartu "Batal" dihitung dari filter yang sama KECUALI status, supaya tetap terlihat berapa yang dibatalkan walau tampilan hanya Aktif.
  const batal = ringkasBom(saringBaris(semuaBaris, { ...filter, status: "batal" }));
  const opsiGudang = gabung(opsi.gudang, hasil ? [...hasil.gudang].map(([id, name]) => ({ id, name })) : []);
  const opsiBarang = gabung(opsi.barang, semuaBaris.map((b) => ({ id: b.item_id, name: b.barang })));
  const opsiPembuat = gabung(opsi.pembuat, semuaBaris.map((b) => ({ id: b.dibuat_oleh, name: b.pembuat })));
  const akun = setelan?.beban_code ?? hasil?.dokumen[0]?.beban_code ?? "740024";

  const parameter = { dari: filter.dari, sampai: filter.sampai, cabang, gudang: filter.gudang, barang: filter.barang, pembuat: filter.pembuat, status: filter.status };
  const unduh = `${LAPORAN_BOM_PATH}/unduh?${new URLSearchParams(parameter)}`;
  const potong = potongHalaman(baris, Number(Array.isArray(sp.hal) ? sp.hal[0] : sp.hal), BARIS_PER_HALAMAN);
  const tautanHalaman = (h: number) => `${LAPORAN_BOM_PATH}?${new URLSearchParams({ ...parameter, tampil: "1", hal: String(h) })}`;
  const kolomRincian = lihatNilai ? 11 : 9;

  return (
    <LaporanPage
      siap={siap} unduhTampilan={false}
      aksi={<Link className="btn-def" href={BOM_PATH} data-tautan-bom><i className="ti ti-first-aid-kit" /> Catat Bahan Operasional Medis</Link>}
      icon="ti-first-aid-kit" title="BAHAN OPERASIONAL MEDIS"
      desc={lihatNilai
        ? "Pemakaian sarung tangan, spuit, alkohol, kapas, dan bahan operasional lain yang dicatat di layar Bahan Operasional Medis. Nilai biaya = qty × HPP FIFO saat dicatat (beban operasional medis)."
        : "Pemakaian bahan operasional medis yang dicatat di layar Bahan Operasional Medis (jumlah saja; nilai biaya hanya untuk Owner, Admin, dan Finance)."}
      filter={<>
        <div><label className="flab">Dari tanggal pakai</label><input className="fi" type="date" name="dari" defaultValue={filter.dari} /></div>
        <div><label className="flab">Sampai tanggal pakai</label><input className="fi" type="date" name="sampai" defaultValue={filter.sampai} /></div>
        <div><label className="flab">Cabang</label>
          <select className="fi" name="cabang" defaultValue={cabang}><option value="">Semua cabang</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div><label className="flab">Gudang</label>
          <select className="fi" name="gudang" defaultValue={filter.gudang}><option value="">Semua gudang</option>
            {opsiGudang.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        <div><label className="flab">Barang</label>
          <select className="fi" name="barang" defaultValue={filter.barang}><option value="">Semua barang</option>
            {opsiBarang.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        <div><label className="flab">Status</label>
          <select className="fi" name="status" defaultValue={filter.status}>
            <option value="aktif">Aktif saja</option><option value="batal">Batal saja</option><option value="semua">Aktif + batal</option></select></div>
        <div><label className="flab">Pembuat</label>
          <select className="fi" name="pembuat" defaultValue={filter.pembuat}><option value="">Semua pembuat</option>
            {opsiPembuat.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
      </>}
      ringkasan={siap && !galat && hasil ? <>
        <KartuAngka items={[
          ...(lihatNilai ? [{ label: "Total nilai biaya (aktif)", nilai: rupiah(ringkas.totalNilai), warna: "#b91c1c" }] : []),
          { label: "Dokumen aktif", nilai: ringkas.jumlahDokumen.toLocaleString("id-ID") },
          { label: "Baris barang aktif", nilai: ringkas.jumlahBaris.toLocaleString("id-ID") },
          { label: lihatNilai ? "Batal (tidak masuk total)" : "Dokumen batal (tidak dihitung)", nilai: lihatNilai ? `${batal.dokumenBatal} dok · ${rupiah(batal.nilaiBatal)}` : String(batal.dokumenBatal) },
        ]} />
      </> : undefined}
    >
      {galat ? <div className="p2ban" role="alert" style={{ color: "#b91c1c" }}>{galat}</div> : hasil && <>
        {lihatNilai && <CekJurnal hasil={hasil} akun={akun} f={filter} />}
        <Rekap perBarang={ringkas.perBarang} perCabang={ringkas.perCabang} total={ringkas} lihatNilai={lihatNilai} />
        <div className="crm-sec" style={{ marginBottom: 0 }}>
          <div className="no-print" style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
            <div style={{ fontSize: 10.5, color: "var(--tm)", maxWidth: 760 }}>
              Rincian per baris barang. Dokumen batal tidak masuk total dan rekap; tampil hanya bila status Batal atau Aktif + batal dipilih.
              {" "}Menampilkan {potong.dari.toLocaleString("id-ID")}–{potong.sampai.toLocaleString("id-ID")} dari {baris.length.toLocaleString("id-ID")} baris (Excel memuat semuanya).
            </div>
            <Link className="btn-def" href={unduh} data-bom-unduh><i className="ti ti-file-spreadsheet" /> Unduh Excel ({baris.length} baris)</Link>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: lihatNilai ? 1200 : 960, width: "100%" }}>
              <thead><tr>
                <th>Tanggal pakai</th><th>No. dokumen</th><th>Cabang</th><th>Gudang</th><th>Barang</th><th>Kode</th><th style={{ textAlign: "right" }}>Jumlah</th>
                {lihatNilai && <><th style={{ textAlign: "right" }}>HPP satuan</th><th style={{ textAlign: "right" }}>Nilai biaya</th></>}
                <th>Pembuat</th><th>Catatan</th><th>Status</th>
              </tr></thead>
              <tbody>
                {potong.isi.map((b) => <BarisRincian key={`${b.doc_id}:${b.item_id}`} b={b} lihatNilai={lihatNilai} />)}
                {baris.length === 0 && <TabelKosong kolom={kolomRincian + 1} pesan="Tidak ada pemakaian yang memenuhi filter pada periode ini." />}
              </tbody>
              {baris.length > 0 && lihatNilai && <tfoot><tr data-bom-total style={{ fontWeight: 700, background: "#f8fafc" }}>
                <td style={sel} colSpan={8}>Total nilai biaya (semua baris aktif sesuai filter)</td><td style={kanan}>{rupiah(ringkas.totalNilai)}</td><td style={sel} colSpan={3} />
              </tr></tfoot>}
            </table>
          </div>
          {potong.totalHalaman > 1 && <nav className="no-print" aria-label="Halaman" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "center", marginTop: 12, fontSize: 12 }}>
            {potong.halaman > 1 ? <Link className="btn-def" href={tautanHalaman(potong.halaman - 1)}>← Sebelumnya</Link> : <span />}
            <span>Halaman {potong.halaman} dari {potong.totalHalaman}</span>
            {potong.halaman < potong.totalHalaman ? <Link className="btn-def" href={tautanHalaman(potong.halaman + 1)}>Berikutnya →</Link> : <span />}
          </nav>}
        </div>
      </>}
    </LaporanPage>
  );
}
