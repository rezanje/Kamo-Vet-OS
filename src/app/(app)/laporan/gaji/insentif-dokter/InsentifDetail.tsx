import Link from "next/link";
import { formatPosMoney } from "@/lib/pos-money";
import {
  LABEL_STATUS, labelPersen, type BarisInsentif, type BlokDokter, type HasilInsentif, type TampilInsentif,
} from "@/lib/insentif-dokter";

// Rincian insentif per dokter — dipakai layar dan halaman cetak/PDF supaya isinya identik.
// Tidak ada tabel rekap per dokter: tiap dokter satu blok rincian dengan satu baris total insentif di ujungnya.

const rp = formatPosMoney;
const num = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const tanggalIndo = (t: string) =>
  new Date(`${t}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Jakarta" });

const KELAS_STATUS = { ada: "#15803d", tidak: "#b45309" } as const;

function BarisTabel({ r, kolomNominal, tautan }: { r: BarisInsentif; kolomNominal: "nominal" | "persen" | "tidak"; tautan: boolean }) {
  return (
    <tr data-status={r.status}>
      <td style={{ fontSize: 10.5 }}>{tanggalIndo(r.tanggal)}</td>
      <td style={{ fontSize: 10.5, fontFamily: "monospace", fontWeight: 600 }}>
        {tautan ? <Link href={r.href} style={{ color: "#2563eb", textDecoration: "none" }}>{r.dokumen}</Link> : r.dokumen}
      </td>
      <td style={{ fontSize: 10.5 }}>{r.cabang}</td>
      <td style={{ fontSize: 10.5 }}>{r.pelanggan}{r.pasien && r.pasien !== "—" ? ` / ${r.pasien}` : ""}</td>
      <td style={{ fontSize: 10.5 }}>{r.item}</td>
      <td style={{ textAlign: "right", fontSize: 10.5 }}>{num(r.qty)}</td>
      <td style={{ textAlign: "right", fontSize: 10.5, color: r.retur ? "#b91c1c" : undefined }}>{rp(r.netto)}</td>
      {kolomNominal === "nominal" && <td style={{ textAlign: "right", fontSize: 10.5 }}>{r.tarif !== null && r.basis === "Nominal tetap per item" ? rp(r.tarif) : "—"}</td>}
      {kolomNominal === "persen" && <td style={{ textAlign: "right", fontSize: 10.5 }}>{r.tarif !== null ? labelPersen(r.tarif) : "—"}</td>}
      <td style={{ fontSize: 10, color: KELAS_STATUS[r.status] }}>{r.alasan}</td>
      {kolomNominal !== "persen" && <td style={{ textAlign: "right", fontSize: 11, fontWeight: 700 }}>{r.insentif === null ? "—" : rp(r.insentif)}</td>}
    </tr>
  );
}

function KepalaTabel({ kolomNominal }: { kolomNominal: "nominal" | "persen" | "tidak" }) {
  return (
    <thead>
      <tr>
        <th style={{ width: 78 }}>Tanggal</th>
        <th style={{ width: 130 }}>No. dokumen</th>
        <th style={{ width: 120 }}>Cabang</th>
        <th>Pelanggan / pasien</th>
        <th>Item</th>
        <th style={{ width: 50, textAlign: "right" }}>Qty</th>
        <th style={{ width: 100, textAlign: "right" }}>Nilai netto</th>
        {kolomNominal === "nominal" && <th style={{ width: 100, textAlign: "right" }}>Nominal / item</th>}
        {kolomNominal === "persen" && <th style={{ width: 60, textAlign: "right" }}>Persen</th>}
        <th style={{ width: 190 }}>Status / alasan</th>
        {kolomNominal !== "persen" && <th style={{ width: 100, textAlign: "right" }}>Insentif</th>}
      </tr>
    </thead>
  );
}

function BlokDokterView({ b, tampil, tautan }: { b: BlokDokter; tampil: TampilInsentif; tautan: boolean }) {
  const persenKategori = ["V", "X", "Y", "Z"].includes(b.kategori);
  const tampilAda = tampil !== "tidak";
  const tampilTidak = tampil !== "ada";
  return (
    <section className="crm-sec insentif-blok" style={{ marginBottom: 14 }} aria-label={`Insentif ${b.nama}`}>
      <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 2 }}>
        {b.nama}
        <span style={{ fontSize: 10.5, fontWeight: 500, color: "var(--tm)", marginLeft: 8 }}>
          Kategori {b.kategori} · {persenKategori ? `${labelPersen(b.persen)} dari omset per cabang` : "insentif tetap per item"}
        </span>
      </div>

      {tampilAda && (
        <>
          <div style={{ fontSize: 11, fontWeight: 700, color: KELAS_STATUS.ada, margin: "8px 0 4px" }}>
            {LABEL_STATUS.ada.toUpperCase()}{persenKategori ? " — penjualan pembentuk omset (semuanya masuk basis omset cabang)" : " — item ada di daftar nominal"}
          </div>
          {!persenKategori && (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 980 }}>
                <KepalaTabel kolomNominal="nominal" />
                <tbody>
                  {b.baris.map((r) => <BarisTabel key={r.id} r={r} kolomNominal="nominal" tautan={tautan} />)}
                  {b.baris.length === 0 && <tr><td colSpan={10} style={{ textAlign: "center", color: "var(--td)", padding: "12px 0", fontSize: 11 }}>Tidak ada baris yang mendapat insentif.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {persenKategori && b.perCabang.map((c) => (
            <div key={c.cabangId ?? `nama:${c.cabang}`} style={{ overflowX: "auto", marginBottom: 8 }}>
              <table className="tbl" style={{ minWidth: 980 }} aria-label={`Omset ${b.nama} ${c.cabang}`}>
                <KepalaTabel kolomNominal="persen" />
                <tbody>
                  <tr><td colSpan={9} style={{ fontSize: 11.5, fontWeight: 800, background: "var(--bg2, #f3f4f6)" }}>Cabang {c.cabang}</td></tr>
                  {c.lines.map((r) => <BarisTabel key={r.id} r={r} kolomNominal="persen" tautan={tautan} />)}
                </tbody>
                <tfoot>
                  <tr data-omset-cabang={c.cabang}>
                    <td colSpan={6} style={{ fontSize: 11, fontWeight: 700 }}>Omset {c.cabang} ({c.jumlahBaris} baris) × {labelPersen(c.persen)}</td>
                    <td style={{ textAlign: "right", fontSize: 11, fontWeight: 700 }}>{rp(c.omset)}</td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{labelPersen(c.persen)}</td>
                    <td style={{ fontSize: 10, color: "var(--tm)" }}>Insentif cabang = omset × persen</td>
                  </tr>
                  <tr>
                    <td colSpan={8} style={{ fontSize: 11, fontWeight: 800, textAlign: "right" }}>Insentif {c.cabang}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 800 }}>{rp(c.insentif)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ))}
          {persenKategori && b.perCabang.length === 0 && <div style={{ fontSize: 11, color: "var(--td)" }}>Tidak ada penjualan bernilai atas nama dokter ini pada saringan ini.</div>}
        </>
      )}

      {tampilTidak && (
        <>
          <div style={{ fontSize: 11, fontWeight: 700, color: KELAS_STATUS.tidak, margin: "10px 0 4px" }}>
            {LABEL_STATUS.tidak.toUpperCase()} — dicek bila ada yang terlewat ({b.tidakAda.length} baris)
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 980 }} aria-label={`Tidak ada insentif ${b.nama}`}>
              <KepalaTabel kolomNominal="tidak" />
              <tbody>
                {b.tidakAda.map((r) => <BarisTabel key={r.id} r={r} kolomNominal="tidak" tautan={tautan} />)}
                {b.tidakAda.length === 0 && <tr><td colSpan={9} style={{ textAlign: "center", color: "var(--td)", padding: "12px 0", fontSize: 11 }}>Tidak ada baris tanpa insentif.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div data-total-dokter style={{ display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 8, fontSize: 12.5, fontWeight: 800 }}>
        <span>Total insentif {b.nama} <span style={{ fontWeight: 500, fontSize: 10, color: "var(--tm)" }}>(hanya kelompok Ada insentif)</span></span>
        <span style={{ color: "#15803d" }}>{rp(b.total)}</span>
      </div>
    </section>
  );
}

export function InsentifDetail({ hasil, tampil, tautan = true }: { hasil: HasilInsentif; tampil: TampilInsentif; tautan?: boolean }) {
  const p = hasil.peringatan;
  return (
    <>
      {hasil.dokter.length === 0 && <div className="crm-sec" style={{ fontSize: 11, color: "var(--td)" }}>Belum ada penjualan dokter berkategori pada saringan ini.</div>}
      {hasil.dokter.map((b) => <BlokDokterView key={b.employeeId} b={b} tampil={tampil} tautan={tautan} />)}
      <div data-total-semua className="crm-sec" style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 800, marginBottom: 12 }}>
        <span>TOTAL INSENTIF SEMUA DOKTER (kelompok Ada insentif)</span>
        <span style={{ color: "#15803d" }}>{rp(hasil.totalSemua)}</span>
      </div>

      <div className="crm-sec" style={{ fontSize: 10.5, lineHeight: 1.6, marginBottom: 12 }} aria-label="Peringatan data">
        <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 4 }}>PERINGATAN DATA</div>
        <div>Dokter pada daftar insentif yang TIDAK ditemukan di data karyawan: {p.dokterTidakCocok.length === 0 ? "tidak ada." : p.dokterTidakCocok.map((d) => `${d.nama} (kategori ${d.kategori})`).join("; ")}</div>
        {p.dokterGanda.length > 0 && <div>Nama dokter yang cocok dengan lebih dari satu karyawan (semua ikut dihitung): {p.dokterGanda.map((g) => `${g.nama} (${g.jumlah})`).join("; ")}</div>}
        <div>Karyawan dengan penjualan peran Dokter tetapi belum punya kategori insentif: {p.tanpaKategori.length === 0 ? "tidak ada." : p.tanpaKategori.map((t) => `${t.nama} (${t.baris} baris, ${rp(t.netto)})`).join("; ")}</div>
        <div>Item bernilai yang tidak ada di daftar nominal (kategori A/B, semua dokter): {p.itemTidakDiDaftar.length === 0 ? "tidak ada." : p.itemTidakDiDaftar.slice(0, 25).map((i) => `${i.item} (qty ${num(i.qty)}, ${rp(i.netto)}${i.mirip ? `, mirip: ${i.mirip}` : ""})`).join("; ")}{p.itemTidakDiDaftar.length > 25 ? ` … dan ${p.itemTidakDiDaftar.length - 25} item lain (lihat Excel).` : ""}</div>
        {p.refundPaketTanpaQty > 0 && <div>Ada {p.refundPaketTanpaQty} baris refund paket klinik tanpa qty (kategori A/B): nominalnya tidak ikut dibalik, mohon cek manual.</div>}
        {(p.namaItemKembarDiDaftar.length > 0 || p.namaDokterKembarDiDaftar.length > 0) && <div>Nama kembar di daftar sumber: {[...p.namaItemKembarDiDaftar, ...p.namaDokterKembarDiDaftar].join("; ")}</div>}
        {p.aliasBermasalah.length > 0 && <div>Alias nama item yang TIDAK berlaku (perbaiki di konfigurasi): {p.aliasBermasalah.map((x) => `${x.sistem} → ${x.daftar} (${x.masalah})`).join("; ")}</div>}
      </div>
    </>
  );
}
