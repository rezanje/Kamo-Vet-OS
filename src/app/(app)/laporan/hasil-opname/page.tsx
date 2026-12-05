import Link from "next/link";
import { redirect } from "next/navigation";
import { LaporanPage, KartuAngka, TabelKosong } from "@/components/LaporanPage";
import { ListLoadFailure } from "@/components/ListPagination";
import { createClient } from "@/lib/supabase/server";
import { paginateReport } from "@/lib/hpp-reports";
import { barisKurangTanpaHarga, hppLabel, loadOpnamePriceReport, methodLabel, opnameFilters, OPNAME_REPORT_PATH, selisihJualHpp, type OpnameRecapGroup, type OpnameReportParams } from "@/lib/opname-price-report";
import { readReportRows, ReportAccessError } from "@/lib/hpp-reports-server";
import { bolehBukaPath } from "@/lib/akses";
import { aturanEfektif, bacaTambahanAkses } from "@/lib/akses-akun";
import { denganTampil, laporanDiminta } from "@/lib/report-gate";
import Decimal from "decimal.js";

const qty = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 8 });
const money = (v: string | null) => {
  if (v === null) return "Tidak tersedia";
  const number = new Decimal(v).toDecimalPlaces(4).toFixed(4);
  const [whole, decimal] = number.replace(/^-/, "").split(".");
  return `${number.startsWith("-") ? "−" : ""}Rp ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${decimal.replace(/0+$/, "").padEnd(2, "0")}`;
};
const kanan = { textAlign: "right" } as const;

type Klien = Awaited<ReturnType<typeof createClient>>;

/** F1-a: satu baris rekap periode (per cabang/gudang atau total) — HPP dan harga jual berdampingan. */
function BarisRekap({ row, total }: { row: OpnameRecapGroup; total?: boolean }) {
  const Sel = total ? "th" : "td";
  return <tr>
    <Sel>{total ? "Total" : row.branch}</Sel><Sel>{total ? "" : row.warehouse}</Sel>
    <Sel style={kanan}>{row.documents}{row.withoutSnapshot ? ` (${row.withoutSnapshot} tanpa snapshot)` : ""}</Sel>
    <Sel style={kanan}>{row.plusCount}</Sel><Sel style={kanan}>{money(row.modal.plus)}</Sel><Sel style={kanan}>{money(row.jual.plus)}</Sel>
    <Sel style={kanan}>{row.minusCount}</Sel><Sel style={kanan}>{money(row.modal.minus)}</Sel><Sel style={kanan}>{money(row.jual.minus)}</Sel>
    <Sel style={kanan}>{money(row.modal.net)}</Sel><Sel style={kanan}>{money(row.jual.net)}</Sel><Sel style={kanan}>{money(row.gap)}</Sel>
  </tr>;
}

/**
 * A1 (meeting 12 Nov 2026): isian filter saja — cek akses yang sama dengan
 * laporan penuh (OWNER/FINANCE aktif + izin modul) dan daftar cabang yang boleh
 * diakses, tanpa membaca gudang, hasil opname, atau snapshot harga.
 */
async function bacaOpsiFilter(client: Klien): Promise<{ id: string; name: string }[]> {
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new ReportAccessError("Sesi tidak ditemukan", 401);
  // E3 (meeting 12 Nov 2026): akses khusus akun + sub-menu ikut dibaca bersamaan; hak buka = akses efektif akun.
  const tambahanP = bacaTambahanAkses(client);
  const { data: profile, error: profileError } = await client.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.is_active !== true || !["OWNER", "FINANCE"].includes(profile.role)) throw new ReportAccessError("Laporan harga opname hanya untuk OWNER dan FINANCE aktif", 403);
  const rules = await readReportRows<{ role: string; module_id: string }>(async (from, to) => {
    const r = await client.from("role_modules").select("role,module_id", { count: "exact" }).eq("role", profile.role).order("module_id").range(from, to);
    return { data: r.data, error: r.error, count: r.count };
  }, row => `${row.role}:${row.module_id}`);
  if (!bolehBukaPath(profile.role, OPNAME_REPORT_PATH, aturanEfektif(profile.role, { rules, ...(await tambahanP) }))) throw new ReportAccessError("Akses modul laporan ditolak", 403);
  const semua = await readReportRows<{ id: string; name: string }>(async (from, to) => {
    const r = await client.from("branches").select("id,name", { count: "exact" }).order("id").range(from, to);
    return { data: r.data, error: r.error, count: r.count };
  });
  const boleh: typeof semua = [];
  for (const branch of semua) {
    const { data, error: branchError } = await client.rpc("user_can_access_branch", { b: branch.id });
    if (branchError) throw new ReportAccessError("Akses cabang hasil opname tidak dapat diverifikasi", 403);
    if (data === true) boleh.push(branch);
  }
  return boleh;
}

export default async function Page({ searchParams }: { searchParams: Promise<OpnameReportParams & { tampil?: string }> }) {
  const input = await searchParams;
  const siap = laporanDiminta(input);
  let report: Awaited<ReturnType<typeof loadOpnamePriceReport>> | null = null;
  let cabangSaja: { id: string; name: string }[] = [];
  let error: unknown = null;
  try {
    if (siap) report = await loadOpnamePriceReport(await createClient(), input);
    else cabangSaja = await bacaOpsiFilter(await createClient());
  }
  catch (caught) { error = caught; }
  if (error instanceof ReportAccessError && error.status === 401) redirect("/login");
  if (error instanceof ReportAccessError && error.status === 403) redirect("/laporan");
  let filters: ReturnType<typeof opnameFilters> | null = null;
  try { filters = report?.filters ?? opnameFilters(input); } catch { /* invalid dates appear below */ }
  // Tautan di dalam laporan (arah, dokumen, halaman) tetap membawa tampil=1.
  const query = (extra: Record<string, string>) => denganTampil(`${OPNAME_REPORT_PATH}?${new URLSearchParams({
    dari: filters?.dari ?? "", sampai: filters?.sampai ?? "", cabang: filters?.cabang ?? "",
    order: filters?.order ?? "", arah: filters?.arah ?? "semua", ...extra,
  })}`);
  // Unduhan dibentuk di server dengan saringan yang sama; tanpa dokumen = rekap periode saja.
  const unduh = (format: "csv" | "xlsx", order: string) => `${OPNAME_REPORT_PATH}/unduh?${new URLSearchParams({
    dari: filters?.dari ?? "", sampai: filters?.sampai ?? "", cabang: filters?.cabang ?? "", order, arah: filters?.arah ?? "semua", format,
  })}`;
  const selected = report?.selected;
  const page = paginateReport(report?.entries ?? [], input.halaman);
  // F1-a: label HPP mengikuti metode (FIFO/average), bukan "Modal FIFO" tetap.
  const hppDok = hppLabel([report?.method]);
  const hppPeriode = hppLabel(report?.recap.methods ?? []);
  const sum = report && selected && !report.legacy ? [
    { label: "Baris sesuai filter", nilai: String(report.shown.length) },
    { label: `Selisih lebih (${hppDok})`, nilai: money(report.modal.plus) },
    { label: "Selisih lebih (harga jual)", nilai: money(report.jual.plus) },
    { label: `Selisih kurang (${hppDok})`, nilai: money(report.modal.minus) },
    { label: "Selisih kurang (harga jual)", nilai: money(report.jual.minus) },
    { label: `Neto (${hppDok})`, nilai: money(report.modal.net) },
    { label: "Neto (harga jual)", nilai: money(report.jual.net) },
    { label: "Selisih harga jual − HPP", nilai: money(selisihJualHpp(report.jual.net, report.modal.net)) },
  ] : report && !selected ? [
    { label: "Dokumen opname", nilai: String(report.recap.total.documents) },
    { label: `Selisih lebih (${hppPeriode})`, nilai: money(report.recap.total.modal.plus) },
    { label: `Selisih kurang (${hppPeriode})`, nilai: money(report.recap.total.modal.minus) },
    { label: `Neto (${hppPeriode})`, nilai: money(report.recap.total.modal.net) },
    { label: "Neto (harga jual)", nilai: money(report.recap.total.jual.net) },
    { label: "Selisih harga jual − HPP", nilai: money(report.recap.total.gap) },
  ] : [];
  // Gagal membaca isian filter tetap ditampilkan (bukan disembunyikan petunjuk kosong).
  return <LaporanPage siap={siap || !!error}icon="ti-clipboard-check" title="HASIL STOK OPNAME"
    desc="Rekap periode dan rincian per dokumen dari snapshot harga saat hasil diposting. HPP = nilai yang dijurnal; harga jual cabang hanya pembanding, bukan dasar jurnal atau faktur selisih."
    unduhTampilan={false}
    aksi={<Link className="btn" href="/laporan/hasil-opname/selisih"><i className="ti ti-eye" /> Pantau selisih SO terbuka</Link>}
    filter={<>
      <div><label className="flab">Dari tanggal</label><input className="fi" name="dari" type="date" defaultValue={filters?.dari} /></div>
      <div><label className="flab">Sampai tanggal</label><input className="fi" name="sampai" type="date" defaultValue={filters?.sampai} /></div>
      <div><label className="flab">Cabang</label><select className="fi" name="cabang" defaultValue={filters?.cabang ?? ""}>
        <option value="">Semua cabang yang diizinkan</option>
        {(report?.branches ?? cabangSaja).map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select></div>
      {/* Changing dates or branch keeps the chosen direction; the selected opname document is a drill-down and is not carried to a new range. */}
      {filters && filters.arah !== "semua" && <input type="hidden" name="arah" value={filters.arah} />}
      <button className="btn bp" type="submit">Terapkan</button>
    </>}
    ringkasan={sum.length ? <KartuAngka items={sum} /> : undefined}>
    {error ? <ListLoadFailure error={error} label="Laporan hasil stok opname" /> : <>
      {selected && <div className="p2ban" style={{ marginBottom: 12 }}>
        <strong>{selected.resultNo}</strong> · {selected.branch} · {selected.warehouse} · {selected.date} · {report?.scope ?? "Cakupan belum tersedia"}.
        <Link href={`/pos/opname/${encodeURIComponent(selected.orderId)}`} style={{ marginLeft: 12 }}>Buka perintah asal</Link>
        <Link href={query({ order: "" })} style={{ marginLeft: 12 }}>Kembali ke rekap periode</Link>
        {report?.revision && <div>Angka harga ini berasal dari posting awal. Koreksi stok revisi {report.revision} tidak mengubah snapshot ini.</div>}
      </div>}
      {selected && report && barisKurangTanpaHarga(report.rows).length > 0 && <div className="p2ban" role="status" data-tanpa-harga-kurang style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
        <b>Barang kurang tanpa harga modal (nilai Rp 0)</b>: {barisKurangTanpaHarga(report.rows).length} barang diposting dengan HPP 0 (lolos sementara). Isi harga beli lalu minta koreksi nilai.
        <ul style={{ margin: "4px 0 2px 18px", padding: 0 }}>{barisKurangTanpaHarga(report.rows).map(row => <li key={row.itemId}>{row.name} ({row.code}) · kurang {qty(Math.abs(row.difference))} {row.unit} · gudang {selected.warehouse}</li>)}</ul>
      </div>}
      {report?.legacy && <div className="p2ban" role="status">Hasil lama ini tidak mempunyai snapshot harga saat posting. Harga historis tidak tersedia.</div>}
      {selected && report?.journalReview && <div className="crm-sec">
        <h3 style={{ marginTop: 0 }}>Rekonsiliasi jurnal hasil asal</h3>
        <p>Perbandingan ini memakai seluruh baris hasil saat posting, termasuk yang tersembunyi oleh filter selisih. Akun lawan mengikuti jurnal yang tercatat dan tetap perlu ditinjau finance.</p>
        <div role="status" className="p2ban">
          {report.journalReview.status === "cocok" ? "Mutasi akun persediaan 170001 cocok dengan nilai HPP hasil asal; jurnal sumber berimbang." :
            report.journalReview.status === "tanpa-selisih" ? "Tidak ada selisih nilai HPP atau jurnal sumber untuk hasil ini." :
              report.journalReview.status === "tidak-tersedia" ? "Nilai HPP historis tidak tersedia; rekonsiliasi otomatis tidak dapat dilakukan." :
                "Mutasi akun persediaan atau kelengkapan jurnal belum cocok. Periksa jurnal dan dokumen asal; jangan posting ulang."}
        </div>
        <p>Selisih lebih {hppDok}: {money(report.journalReview.expectedGain)} · Debit 170001: {money(report.journalReview.ledgerGain)}. Selisih kurang {hppDok}: {money(report.journalReview.expectedLoss)} · Kredit 170001: {money(report.journalReview.ledgerLoss)}.</p>
        <p style={{ fontSize: 11 }}>Posting sejak F1 (Nov 2026): selisih lebih dikreditkan ke 810004 Pendapatan Lain-lain, selisih kurang didebit ke 720010 Beban Selisih Stok. Posting sebelumnya memakai 720010 untuk keduanya.</p>
        {report.journalReview.journals.length ? <ul>{report.journalReview.journals.map(journal => <li key={journal.id}>
          <Link href={`/keuangan/jurnal?entry=${encodeURIComponent(journal.id)}`}>{journal.number}</Link> · debit {money(journal.debit)}, kredit {money(journal.credit)} · {journal.accounts.join(", ")}{journal.valid ? "" : " · perlu diperiksa"}
        </li>)}</ul> : <p>Jurnal sumber belum ditemukan.</p>}
      </div>}
      {selected && !report?.legacy && <div className="crm-sec">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <span className="flab">Selisih:</span>
          {(["semua", "lebih", "kurang", "sama"] as const).map(arah => <Link key={arah} href={query({ arah })}>{arah === "semua" ? "Semua" : arah === "lebih" ? "Lebih" : arah === "kurang" ? "Kurang" : "Sama"}</Link>)}
          <Link className="btn" href={unduh("csv", selected.orderId)}>Unduh CSV</Link>
          <Link className="btn" href={unduh("xlsx", selected.orderId)}>Unduh Excel</Link>
        </div>
        <div className="p2ban" style={{ marginBottom: 12 }}>
          {`Metode HPP dokumen ini: ${methodLabel(report?.method) || "tidak diketahui"}. ${hppDok} satuan untuk selisih kurang adalah HPP keluar per unit; untuk selisih lebih adalah biaya masuk/acuan PO per unit. Keduanya cocok dengan nilai selisih yang dijurnal. Barang tanpa selisih memakai nilai stok setelah posting. Harga jual cabang hanya pembanding.`}
        </div>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 1180 }}><thead><tr>
          <th>Kode</th><th>Barang</th><th>Satuan</th><th>Sistem</th><th>Fisik</th><th>Selisih</th>
          <th>{hppDok} satuan</th><th>Nilai selisih {hppDok}</th><th>Harga jual cabang</th><th>Nilai selisih harga jual</th><th>Selisih jual − HPP</th><th>Sumber {hppDok}</th>
        </tr></thead><tbody>
          {report?.shown.map(row => <tr key={row.itemId}>
            <td>{row.code}</td><td>{row.name}</td><td>{row.unit}</td>
            <td style={kanan}>{qty(row.systemQty)}</td><td style={kanan}>{qty(row.physicalQty)}</td>
            <td style={kanan}>{row.difference > 0 ? "+" : ""}{qty(row.difference)}</td>
            <td style={kanan}>{money(row.unitCost)}</td><td style={kanan}>{money(row.modalDifference)}</td>
            <td style={kanan}>{money(row.branchPrice)}</td><td style={kanan}>{money(row.saleDifference)}</td>
            <td style={kanan}>{money(selisihJualHpp(row.saleDifference, row.modalDifference))}</td>
            <td>{row.modalDifferenceSource}</td>
          </tr>)}
          {!report?.shown.length && <TabelKosong kolom={12} pesan="Tidak ada baris untuk filter ini." />}
        </tbody></table></div>
      </div>}
      {report && <div className="crm-sec" data-rekap-opname><h3 style={{ marginTop: 0 }}>Rekap periode per cabang &amp; gudang</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 11 }}>Semua dokumen pada periode dan cabang terpilih. Angka dari posting awal; koreksi sesudahnya tidak mengubah rekap{report.recap.total.corrected ? ` (${report.recap.total.corrected} dokumen pernah dikoreksi)` : ""}.</span>
          <Link className="btn" href={unduh("csv", "")}>Unduh rekap CSV</Link>
          <Link className="btn" href={unduh("xlsx", "")}>Unduh rekap Excel</Link>
        </div>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 1180 }}><thead><tr>
          <th>Cabang</th><th>Gudang</th><th>Dokumen</th>
          <th>Baris lebih</th><th>Lebih ({hppPeriode})</th><th>Lebih (harga jual)</th>
          <th>Baris kurang</th><th>Kurang ({hppPeriode})</th><th>Kurang (harga jual)</th>
          <th>Neto ({hppPeriode})</th><th>Neto (harga jual)</th><th>Selisih jual − HPP</th>
        </tr></thead><tbody>
          {report.recap.groups.map(row => <BarisRekap key={row.key} row={row} />)}
          {report.recap.groups.length > 0 && <BarisRekap row={report.recap.total} total />}
          {!report.recap.groups.length && <TabelKosong kolom={12} pesan="Belum ada hasil opname pada periode dan cabang terpilih." />}
        </tbody></table></div>
      </div>}
      <div className="crm-sec"><h3 style={{ marginTop: 0 }}>Hasil dalam periode</h3>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 650 }}><thead><tr>
          <th>Hasil</th><th>Perintah</th><th>Tanggal</th><th>Cabang</th><th>Gudang</th><th>Detail</th>
        </tr></thead><tbody>
          {page.rows.map(row => <tr key={row.resultId}>
            <td>{row.resultNo}</td><td>{row.orderNo}</td><td>{row.date}</td><td>{row.branch}</td><td>{row.warehouse}</td>
            <td><Link href={query({ order: row.orderId })}>Lihat laporan</Link></td>
          </tr>)}
          {!page.rows.length && <TabelKosong kolom={6} pesan="Belum ada hasil opname pada periode dan cabang terpilih." />}
        </tbody></table></div>
        {page.pages > 1 && <div style={{ marginTop: 10 }}>Halaman {page.page} dari {page.pages}. {page.page > 1 && <Link href={query({ halaman: String(page.page - 1) })}>Sebelumnya</Link>} {page.page < page.pages && <Link href={query({ halaman: String(page.page + 1) })}>Berikutnya</Link>}</div>}
      </div>
    </>}
  </LaporanPage>;
}
