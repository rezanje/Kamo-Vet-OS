import {
  angkaQty, CATATAN_DARI_PENJUAL_LEMBAR, labelDicetak, labelSubjudul, labelTarif, namaKlinik, rupiahDesimal, rupiahUtuh, tanggalPendek,
  type BarisLembar, type CabangLembar, type LembarDokter,
} from "@/lib/insentif-dokter-lembar";
import { labelPersen } from "@/lib/insentif-dokter";

// "Versi dokter": lembar "Rincian Insentif Dokter" per dokter (A4 lanskap, mengikuti desain acuan Mba Anisa) untuk dikirim ke
// dokter yang bersangkutan. Hanya penyajian; semua angka datang dari lib/insentif-dokter-lembar (turunan hitungInsentifDokter).
// Baris "Tidak ada insentif" tidak pernah dirender di sini.

const NAVY = "#172b4d";
const ABU = "#65758b";
const HIJAU = "#16794b";

// @page harus di tingkat atas (bukan di dalam @media) supaya semua peramban memakainya: A4 lanskap, margin 10 mm.
export const GAYA_LEMBAR_DOKTER = `
@page{size:A4 landscape;margin:10mm}
.lembar-halaman{background:#e5e7eb;padding:14px 8px;color:${NAVY};font-family:Helvetica,Arial,sans-serif}
.lembar{background:#fff;width:297mm;max-width:100%;margin:0 auto 14px;padding:12mm 14mm 8mm;box-sizing:border-box;box-shadow:0 1px 4px rgba(0,0,0,.25);color:${NAVY};font-size:10.5pt;line-height:1.3;display:flex;flex-direction:column;min-height:180mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lembar h1{font-size:22pt;font-weight:800;margin:0;color:${NAVY};line-height:1.1}
.lembar .sub{font-size:10pt;color:${ABU};margin:3px 0 12px;letter-spacing:.01em}
.lembar .strip{display:grid;border:1px solid #dfe3ee;background:#f3f5fa;margin-bottom:10px}
.lembar .strip.info{grid-template-columns:3fr 1fr 2fr 3fr}
.lembar .strip.angka{grid-template-columns:2fr 1fr 2fr;background:#fff}
.lembar .sel{padding:7px 12px;min-width:0}
.lembar .strip.angka .sel{padding:9px 14px}
.lembar .sel + .sel{border-left:1px solid #dfe3ee}
.lembar .lab{display:block;font-size:9pt;font-weight:800;text-transform:uppercase;letter-spacing:.03em;color:${NAVY}}
.lembar .strip.angka .lab{color:${ABU};margin-bottom:4px}
.lembar .val{display:block;font-size:11pt;margin-top:2px}
.lembar .besar{display:block;font-size:19pt;font-weight:800;line-height:1.15;color:${NAVY}}
.lembar .besar.hijau{font-size:23pt;color:${HIJAU}}
.lembar .judul{font-size:11pt;font-weight:800;text-transform:uppercase;margin:4px 0 5px;break-after:avoid;page-break-after:avoid}
.lembar .judul small{font-size:10pt;font-weight:600;color:${ABU};text-transform:none;margin-left:8px}
.lembar table{width:100%;border-collapse:collapse;font-size:10.5pt;margin-bottom:8px}
.lembar thead{display:table-header-group}
.lembar th{background:${NAVY};color:#fff;font-size:9pt;font-weight:800;text-transform:uppercase;letter-spacing:.02em;text-align:left;padding:5px 8px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lembar td{padding:3px 8px;border-bottom:1px solid #e6e9f1;vertical-align:top}
.lembar tbody tr:nth-child(even) td{background:#f7f8fb;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lembar th.r,.lembar td.r{text-align:right;white-space:nowrap}
.lembar td.nw{white-space:nowrap}
.lembar tr{break-inside:avoid;page-break-inside:avoid}
.lembar .hasil{display:flex;justify-content:space-between;align-items:center;gap:16px;border:1px solid #cfe6d8;background:#ecf6f0;padding:8px 14px;margin:2px 0 6px;break-inside:avoid;page-break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lembar .hasil .kiri{min-width:0}
.lembar .hasil .lab{font-size:9.5pt}
.lembar .hasil .rumus{display:block;font-size:11pt}
.lembar .hasil .kanan{display:flex;align-items:baseline;gap:18px}
.lembar .hasil .kanan .lab{font-size:10pt}
.lembar .hasil .angka{font-size:18pt;font-weight:800;color:${HIJAU}}
.lembar .hasil.total{border-width:2px;border-color:${HIJAU}}
.lembar .catatan{font-size:9pt;color:${ABU};margin:4px 0 0}
.lembar .catatan b{font-weight:800}
.lembar .kaki{margin-top:auto;padding-top:14px;display:flex;justify-content:space-between;font-size:8.5pt;color:${ABU};border-top:1px solid #dfe3ee}
.lembar .cabang-judul{font-size:11pt;font-weight:800;margin:8px 0 4px;break-after:avoid;page-break-after:avoid}
@media print{
  .lembar-halaman{background:#fff;padding:0}
  .lembar{width:auto;max-width:none;margin:0;padding:0;box-shadow:none;min-height:186mm}
  .lembar + .lembar{break-before:page;page-break-before:always}
}
`;

function TabelTransaksi({ baris, kolomNilai }: { baris: BarisLembar[]; kolomNilai: string }) {
  return (
    <table aria-label="Transaksi pembentuk insentif">
      <thead>
        <tr>
          <th style={{ width: "8%" }}>Tanggal</th>
          <th style={{ width: "15%" }}>No. dokumen</th>
          <th style={{ width: "22%" }}>Pelanggan / pasien</th>
          <th>Item</th>
          <th className="r" style={{ width: "6%" }}>Qty</th>
          <th className="r" style={{ width: "15%" }}>{kolomNilai}</th>
        </tr>
      </thead>
      <tbody>
        {baris.map((r) => (
          <tr key={r.id}>
            <td className="nw">{tanggalPendek(r.tanggal)}</td>
            <td className="nw">{r.dokumen}</td>
            <td>{r.pelangganPasien}</td>
            <td>{r.item}{r.dariPenjual ? "*" : ""}</td>
            <td className="r">{angkaQty(r.qty)}</td>
            <td className="r">{rupiahDesimal(r.nilai)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BarHasil({ kiriLabel, kiriRumus, kananLabel, kananAngka, total }: { kiriLabel?: string; kiriRumus?: string; kananLabel: string; kananAngka: number; total?: boolean }) {
  return (
    <div className={`hasil${total ? " total" : ""}`} data-hasil>
      <div className="kiri">
        {kiriLabel && <span className="lab">{kiriLabel}</span>}
        {kiriRumus && <span className="rumus">{kiriRumus}</span>}
      </div>
      <div className="kanan">
        <span className="lab">{kananLabel}</span>
        <span className="angka">{rupiahUtuh(kananAngka)}</span>
      </div>
    </div>
  );
}

function BlokPersen({ c, banyak }: { c: CabangLembar; banyak: boolean }) {
  return (
    <section data-cabang={c.cabang}>
      {banyak && <div className="cabang-judul">{namaKlinik(c.cabang)}</div>}
      <TabelTransaksi baris={c.baris} kolomNilai="Nilai netto" />
      {c.omset !== null && c.persen !== null && (
        <BarHasil
          kiriLabel="Perhitungan" kiriRumus={`${rupiahDesimal(c.omset)} × ${labelPersen(c.persen)}`}
          kananLabel={banyak ? `Insentif ${c.cabang}` : "Insentif dokter"} kananAngka={c.insentif}
        />
      )}
    </section>
  );
}

export function LembarDokterView({ l, dari, sampai, dicetak }: { l: LembarDokter; dari: string; sampai: string; dicetak: Date }) {
  const banyak = l.cabang.length > 1;
  const namaCabang = l.cabang.map((c) => c.cabang);
  const omsetTotal = l.cabang.reduce((j, c) => j + (c.omset ?? 0), 0);
  const jumlahTindakan = l.rekap.reduce((j, g) => j + g.qty, 0);
  const persen = l.jenis === "persen";
  return (
    <section className="lembar" data-lembar-dokter={l.employeeId} aria-label={`Lembar insentif ${l.nama}`}>
      <h1>RINCIAN INSENTIF DOKTER</h1>
      <div className="sub">{labelSubjudul(namaCabang, dari, sampai)}</div>

      <div className="strip info">
        <div className="sel"><span className="lab">Dokter</span><span className="val">{l.nama}</span></div>
        <div className="sel"><span className="lab">Kategori</span><span className="val">{l.kategori}</span></div>
        <div className="sel"><span className="lab">Tarif insentif</span><span className="val">{labelTarif(l)}</span></div>
        <div className="sel"><span className="lab">Cabang</span><span className="val">{namaCabang.length === 0 ? "-" : namaCabang.map(namaKlinik).join(", ")}</span></div>
      </div>

      <div className="strip angka" data-ringkas>
        {persen ? (
          <>
            <div className="sel"><span className="lab">Total omset terhitung</span><span className="besar">{rupiahDesimal(omsetTotal)}</span></div>
            <div className="sel"><span className="lab">Persentase</span><span className="besar">{labelPersen(l.persen)}</span></div>
          </>
        ) : (
          <>
            <div className="sel"><span className="lab">Jumlah tindakan</span><span className="besar">{angkaQty(jumlahTindakan)}</span></div>
            <div className="sel"><span className="lab">Jenis tindakan</span><span className="besar">{l.rekap.length}</span></div>
          </>
        )}
        <div className="sel"><span className="lab">Total insentif</span><span className="besar hijau" data-total-dokter>{rupiahUtuh(l.total)}</span></div>
      </div>

      {persen && (
        <>
          <div className="judul">Transaksi pembentuk insentif</div>
          {l.cabang.map((c) => <BlokPersen key={c.cabangId ?? `nama:${c.cabang}`} c={c} banyak={banyak} />)}
          {banyak && <BarHasil kananLabel="Total insentif dokter" kananAngka={l.total} total />}
        </>
      )}

      {!persen && l.rekap.length > 0 && (
        <>
          <div className="judul">Tindakan pembentuk insentif</div>
          <table aria-label="Rekap per item">
            <thead>
              <tr>
                <th>Item</th>
                <th className="r" style={{ width: "12%" }}>Jumlah</th>
                <th className="r" style={{ width: "20%" }}>Insentif per unit</th>
                <th className="r" style={{ width: "20%" }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {l.rekap.map((g) => (
                <tr key={`${g.item}|${g.tarif}`}>
                  <td>{g.item}{g.dariPenjual ? "*" : ""}</td>
                  <td className="r">{angkaQty(g.qty)}</td>
                  <td className="r">{g.tarif === null ? "-" : rupiahDesimal(g.tarif)}</td>
                  <td className="r">{rupiahUtuh(g.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <BarHasil kiriLabel="Perhitungan" kiriRumus="Jumlah × insentif per unit, dijumlah" kananLabel="Insentif dokter" kananAngka={l.total} />
        </>
      )}
      {!persen && l.tampilRincian && l.rekap.length > 0 && (
        <>
          <div className="judul">Rincian per transaksi</div>
          {l.cabang.map((c) => (
            <section key={c.cabangId ?? `nama:${c.cabang}`} data-cabang={c.cabang}>
              {banyak && <div className="cabang-judul">{namaKlinik(c.cabang)}</div>}
              <TabelTransaksi baris={c.baris} kolomNilai="Insentif" />
            </section>
          ))}
        </>
      )}

      {!l.adaIsi && <p className="catatan" data-kosong>Tidak ada transaksi yang membentuk insentif pada periode ini.</p>}
      {l.adaIsi && (
        <p className="catatan" data-catatan>
          <b>CATATAN •</b>{" "}
          {persen
            ? `Total dihitung dari ${l.jumlahBaris} baris transaksi bernilai di atas. Nilai insentif dibulatkan ke rupiah.`
            : `Total dihitung dari ${l.jumlahBaris} baris transaksi yang mendapat insentif. Insentif tiap baris dibulatkan ke rupiah.`}
          {l.adaDariPenjual && <span data-catatan-penjual> * {CATATAN_DARI_PENJUAL_LEMBAR}</span>}
        </p>
      )}
      <div className="kaki" data-kaki>
        <span>KAMO PETS CLINIC &nbsp;•&nbsp; LAPORAN INSENTIF DOKTER</span>
        <span>Dokumen ringkasan &nbsp;•&nbsp; Dicetak {labelDicetak(dicetak)}</span>
      </div>
    </section>
  );
}
