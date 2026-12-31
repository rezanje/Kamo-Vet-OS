import Link from "next/link";
import { denganTampil } from "@/lib/report-gate";

type Lembar = { hal: number; totalHal: number; awal: number; isi: unknown[] };

/** Keterangan + unduhan lengkap di atas tabel laporan yang barisnya dibagi halaman. */
export function BarUnduhLembar({ path, params, lembar, total, satuan }: { path: string; params: Record<string, string>; lembar: Lembar; total: number; satuan: string }) {
  const n = (x: number) => x.toLocaleString("id-ID");
  return (
    <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
      <span style={{ fontSize: 10.5, color: "var(--tm)" }}>
        Menampilkan {n(lembar.awal + 1)}–{n(lembar.awal + lembar.isi.length)} dari {n(total)} {satuan}. Angka ringkasan di atas dan berkas Excel memuat semuanya.
      </span>
      {/* <a> biasa: tautan unduhan tidak boleh ikut dimuat di muka oleh Link. */}
      <a className="btn-def" href={`${path}/unduh?${new URLSearchParams(params)}`}><i className="ti ti-file-spreadsheet" /> Unduh Excel ({n(total)} {satuan})</a>
    </div>
  );
}

export function NavLembar({ path, params, lembar }: { path: string; params: Record<string, string>; lembar: Lembar }) {
  if (lembar.totalHal < 2) return null;
  const ke = (hal: number) => denganTampil(`${path}?${new URLSearchParams({ ...params, hal: String(hal) })}`);
  return (
    <nav className="no-print" aria-label="Halaman" style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "center", marginTop: 12, fontSize: 12 }}>
      {lembar.hal > 1 ? <Link className="btn-def" prefetch={false} href={ke(lembar.hal - 1)}>← Sebelumnya</Link> : <span />}
      <span>Halaman {lembar.hal} dari {lembar.totalHal}</span>
      {lembar.hal < lembar.totalHal ? <Link className="btn-def" prefetch={false} href={ke(lembar.hal + 1)}>Berikutnya →</Link> : <span />}
    </nav>
  );
}
