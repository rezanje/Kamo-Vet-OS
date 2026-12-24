import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LaporanPage, KartuAngka, TabelKosong } from "./LaporanPage";
import { inventoryMethod, loadCompoundReport, loadInventoryReport, normalizeReportFilters, readReportRows, reportScope, REPORT_PATHS, type ReportKind, type ReportParams, type CompoundReport, type InventoryReport } from "@/lib/hpp-reports-server";
import { compoundTable, compoundIngredientsTable, compoundReconciliationTable, inventoryTable, reportWIB, type ReportCell, type ReportColumn } from "@/lib/hpp-reports-export";
import { hppReportError } from "@/lib/hpp-reports-download";
import { paginateReport } from "@/lib/hpp-reports";
import { denganTampil } from "@/lib/report-gate";
import { hariIniWIB } from "@/lib/tanggal";
import { PERAN_HPP_BAWAAN } from "@/lib/hpp-akses";

const tanggalPanjang = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const money = (value: number | null) => value === null ? "Belum lengkap" : `Rp ${value.toLocaleString("id-ID",{ minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const percent = (value: number | null) => value === null ? "—" : `${value.toLocaleString("id-ID",{ maximumFractionDigits: 2 })}%`;
function cellText(value: ReportCell, column: ReportColumn): string {
  if (value === null) return "—";
  if (typeof value === "number") {
    if (column.format === "money") return money(value);
    if (column.format === "percent") return percent(value);
    return value.toLocaleString("id-ID",{ maximumFractionDigits: 8 });
  }
  return value;
}

type OpsiFilter = { role: string; branches: InventoryReport["scope"]["branches"]; warehouses: InventoryReport["warehouses"]; method: InventoryReport["method"] | null };

/**
 * A1 (meeting 12 Nov 2026): isian filter saja — cek akses yang sama dengan
 * laporan penuh (reportScope) dan daftar gudang untuk nilai persediaan, tanpa
 * membaca stok, lapisan, atau baris invoice racikan.
 */
async function bacaOpsiFilter(kind: ReportKind, params: ReportParams): Promise<OpsiFilter> {
  const client = await createClient();
  const scope = await reportScope(client, REPORT_PATHS[kind], normalizeReportFilters(params).cabang);
  if (kind !== "inventory") return { role: scope.role, branches: scope.branches, warehouses: [], method: null };
  const [method, warehouses] = await Promise.all([
    inventoryMethod(client),
    scope.branchIds.length ? readReportRows<OpsiFilter["warehouses"][number]>(async (from, to) => {
      const r = await client.from("warehouses").select("id,branch_id,code,name,type,is_active", { count: "exact" })
        .in("branch_id", scope.branchIds).order("id").range(from, to);
      return { data: r.data as OpsiFilter["warehouses"] | null, error: r.error, count: r.count };
    }) : Promise.resolve([] as OpsiFilter["warehouses"]),
  ]);
  return { role: scope.role, branches: scope.branches, warehouses, method };
}

export async function HppReportPage({ kind, params, siap }: {
  kind: ReportKind; params: ReportParams;
  /** A1: false = Tampilkan belum ditekan; hanya isian filter yang dibaca. */
  siap: boolean;
}) {
  let report: InventoryReport | CompoundReport | undefined;
  let opsi: OpsiFilter | undefined;
  let message = "";
  try {
    if (siap) {
      const client = await createClient();
      report = kind === "inventory" ? await loadInventoryReport(client,params) : await loadCompoundReport(client,params);
    } else opsi = await bacaOpsiFilter(kind, params);
  } catch (error) {
    const failure = hppReportError(error);
    if (failure.status === 401) redirect("/login");
    if (failure.status === 403) redirect("/laporan");
    message = failure.message;
  }
  const filters = report?.filters ?? normalizeReportFilters(params);
  const branches = report?.scope.branches ?? opsi?.branches ?? [];
  const inventory = report && "warehouses" in report ? report : undefined;
  const compound = report && "doctors" in report ? report : undefined;
  const warehouses = inventory?.warehouses ?? opsi?.warehouses ?? [];
  const method = inventory?.method ?? opsi?.method;
  const ingredientView = kind === "compound" && params.rincian === "bahan";
  const reconciliationView = kind === "compound" && params.rincian === "rekonsiliasi";
  const table = inventory ? inventoryTable(inventory) : compound ? reconciliationView ? compoundReconciliationTable(compound) : ingredientView ? compoundIngredientsTable(compound) : compoundTable(compound) : undefined;
  const pagination = paginateReport(table?.rows ?? [],params.halaman);
  const path = REPORT_PATHS[kind];
  const query = new URLSearchParams({ cabang: filters.cabang, q: filters.q,
    ...(kind === "inventory" ? { gudang: filters.gudang, masalah: filters.masalah, ...(filters.tanggal ? { tanggal: filters.tanggal } : {}) } : { dari: filters.dari, sampai: filters.sampai, dokter: filters.dokter, ...(reconciliationView ? { rincian: "rekonsiliasi" } : ingredientView ? { rincian: "bahan" } : {}) }) });
  // Halaman berikut/sebelumnya tetap membawa tampil=1 supaya tidak kembali kosong.
  const pageHref = (page: number) => denganTampil(`${path}?${query}&halaman=${page}`);
  const cards = inventory ? [
    { label: "Barang / gudang", nilai: String(inventory.summary.count) },
    { label: inventory.method === "moving_average" ? "Subtotal saldo ber-HPP" : "Subtotal lapisan ber-HPP", nilai: money(inventory.summary.pricedValue) },
    { label: "Nilai persediaan lengkap", nilai: money(inventory.summary.value) },
    { label: "Baris perlu rekonsiliasi / HPP", nilai: String(inventory.summary.reconciliationCount), warna: inventory.summary.reconciliationCount ? "#b45309" : "#15803d" },
  ] : compound ? [
    { label: "Baris / jumlah racikan", nilai: `${compound.rows.length} / ${compound.summary.qty.toLocaleString("id-ID")}` },
    { label: "Penjualan setelah diskon item", nilai: money(compound.summary.revenue) },
    { label: "HPP baris tercakup", nilai: money(compound.summary.cost) },
    { label: "Laba kotor baris tercakup", nilai: money(compound.summary.grossProfit) },
    { label: "Margin baris tercakup", nilai: percent(compound.summary.margin) },
    { label: "Baris perlu rekonsiliasi tautan / HPP", nilai: String(compound.reconciliation.length), warna: compound.reconciliation.length ? "#b45309" : "#15803d" },
    { label: "Baris tanpa HPP", nilai: String(compound.summary.missingCost), warna: compound.summary.missingCost ? "#b45309" : "#15803d" },
  ] : [];
  // Pesan gagal baca tetap ditampilkan walau laporan belum diminta.
  return <LaporanPage siap={siap || !!message} icon={kind === "inventory" ? "ti-package" : "ti-flask"}
    title={kind === "inventory" ? `NILAI PERSEDIAAN ${method === "moving_average" ? "RATA-RATA BERGERAK" : "FIFO"} ${filters.tanggal ? `PER ${tanggalPanjang(filters.tanggal).toUpperCase()}` : "SAAT INI"}` : "HPP & MARGIN RACIKAN"}
    desc={kind === "inventory" ? "Saldo satuan dasar dan nilai persediaan, termasuk barang atau gudang nonaktif." : "Racikan yang sudah ditagih pada invoice aktif, dengan HPP historis setiap baris."}
    unduhTampilan={false}
    filter={<>
      {kind === "compound" && <>
        <div><label className="flab">Dari tanggal (WIB)</label><input className="fi" name="dari" type="date" defaultValue={filters.dari} /></div>
        <div><label className="flab">Sampai tanggal (WIB)</label><input className="fi" name="sampai" type="date" defaultValue={filters.sampai} /></div>
      </>}
      <div><label className="flab">Cabang</label><select className="fi" name="cabang" defaultValue={filters.cabang}>
        <option value="">Semua cabang</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select></div>
      {kind === "inventory" && <>
        {/* Permintaan Aldi 14 Des 2026: nilai stok per tanggal tertentu (mis. pekan lalu). Kosong = hari ini. */}
        <div><label className="flab">Per tanggal (WIB)</label><input className="fi" name="tanggal" type="date" defaultValue={filters.tanggal} max={hariIniWIB()} title="Kosongkan untuk posisi hari ini" /></div>
        <div><label className="flab">Gudang</label><select className="fi" name="gudang" defaultValue={filters.gudang}>
          <option value="">Semua gudang</option>{warehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name} ({warehouse.type}){!warehouse.is_active ? " · nonaktif" : ""}</option>)}
        </select></div>
        <div><label className="flab">Cakupan</label><select className="fi" name="masalah" defaultValue={filters.masalah}>
          <option value="">Semua saldo</option><option value="ya">Perlu rekonsiliasi / HPP</option>
        </select></div>
      </>}
      {kind === "compound" && <div><label className="flab">Rincian</label><select className="fi" name="rincian" defaultValue={reconciliationView ? "rekonsiliasi" : ingredientView ? "bahan" : "margin"}>
        <option value="margin">Margin per racikan</option><option value="bahan">Bahan dan HPP historis</option><option value="rekonsiliasi">Perlu rekonsiliasi tautan / HPP</option>
      </select></div>}
      {kind === "compound" && <div><label className="flab">Dokter kunjungan</label><select className="fi" name="dokter" defaultValue={filters.dokter}>
        <option value="">Semua dokter</option>{compound?.doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
        {/* Daftar dokter berasal dari data laporan; sebelum Tampilkan, pilihan dari URL tetap terbawa. */}
        {!compound && filters.dokter && <option value={filters.dokter}>Dokter terpilih</option>}
      </select></div>}
      <div><label className="flab">Cari</label><input className="fi" name="q" defaultValue={filters.q} maxLength={120} placeholder={kind === "inventory" ? "Barang / kode / gudang" : "Racikan / invoice / dokter"} /></div>
      <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
    </>}
    ringkasan={report ? <KartuAngka items={cards} /> : undefined}
  >
    {kind === "inventory" && <p className="crm-sec" style={{ fontSize: 12 }}>Isi <b>Per tanggal</b> untuk melihat nilai stok pada tanggal lampau (taksiran dari kartu stok).{PERAN_HPP_BAWAAN.includes(report?.scope.role ?? opsi?.role ?? "") && <> · <Link href="/laporan/nilai-persediaan/historis">Valuasi rata-rata bergerak vs buku besar →</Link></>}</p>}
    {message ? <div className="p2ban" style={{ color: "#b91c1c" }}>{message}</div> : table && report ? <div className="crm-sec">
      <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <span style={{ fontSize: 11, color: "var(--td)" }}>Dibaca {reportWIB(report.readAt)} WIB</span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="btn-def" href={`${path}/unduh?${query}`}><i className="ti ti-download" /> CSV ({table.rows.length} baris)</Link>
          <Link className="btn-def" href={`${path}/unduh?${query}&format=xlsx`}>Excel lengkap</Link>
          <a className="btn-def" href={`${path}/unduh?${query}&format=print`} target="_blank" rel="noopener noreferrer">Cetak / PDF lengkap</a>
        </div>
      </div>
      {inventory?.asOf && <div role="status" className="p2ban" style={{ background: "#eff6ff", border: ".5px solid #93c5fd", color: "#1d4ed8", marginBottom: 12 }}>
        Posisi akhir hari {tanggalPanjang(inventory.asOf)}: stok dan nilai hari ini dikurangi semua keluar-masuk barang di kartu stok sesudah tanggal itu.
        Ini taksiran dari kartu stok, bukan angka tutup buku; koreksi harga beli yang tidak lewat kartu stok tidak ikut mundur.
      </div>}
      <div style={{ overflowX: "auto" }}><table className="tbl" style={{ width: "100%", minWidth: 1600 }}>
        <thead><tr>{table.columns.map(column => <th key={column.label} style={{ textAlign: column.format ? "right" : "left" }}>{column.label}</th>)}</tr></thead>
        <tbody>{pagination.rows.map(row => <tr key={row.id}>{row.cells.map((value,index) => <td key={index} style={{ textAlign: table.columns[index].format ? "right" : "left", whiteSpace: table.columns[index].format ? "nowrap" : undefined }}>
          {row.cellLinks?.[index] ? <Link href={row.cellLinks[index].href} title={row.cellLinks[index].title}>{cellText(value,table.columns[index])}</Link> : row.href && index === 1 ? <Link href={row.href}>{cellText(value,table.columns[index])}</Link> : cellText(value,table.columns[index])}
        </td>)}</tr>)}
        {pagination.rows.length === 0 && <TabelKosong kolom={table.columns.length} pesan="Belum ada data untuk pilihan ini." />}</tbody>
      </table></div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, fontSize: 11 }}>
        <span>Halaman {pagination.page} dari {pagination.pages} · Ringkasan mencakup semua {table.rows.length} baris.</span>
        <div style={{ display: "flex", gap: 8 }}>
          {pagination.page > 1 && <Link className="btn-def" href={pageHref(pagination.page-1)}>Sebelumnya</Link>}
          {pagination.page < pagination.pages && <Link className="btn-def" href={pageHref(pagination.page+1)}>Berikutnya</Link>}
        </div>
      </div>
      <div style={{ fontSize: 11, color: "var(--td)", marginTop: 14, lineHeight: 1.7 }}>
        {inventory ? <>
          {inventory.method === "moving_average" ? "Nilai persediaan memakai qty stok dikali HPP rata-rata bergerak per barang dan gudang. Stok negatif dengan HPP yang tersedia tetap menampilkan nilai negatif. Qty lapisan dipakai untuk rekonsiliasi fisik; harga lapisan tidak menentukan nilai rata-rata." : "Subtotal ber-HPP hanya menjumlahkan lapisan dengan harga pokok positif. Nilai lengkap dan HPP rata-rata ditampilkan setelah seluruh qty tercakup dan saldo stok cocok dengan lapisan."}
          Lapisan kadaluarsa tetap bernilai. Selisih dapat berasal dari histori stok atau perubahan selama pembacaan; laporan ini tidak memperbaiki saldo. Posisi per tanggal lampau dihitung mundur dari kartu stok.
        </> : compound ? <>
          Penjualan memakai tanggal invoice dan diskon per item, termasuk invoice belum lunas. Diskon tingkat invoice dan pajak belum dialokasikan, sehingga jumlah ini bisa berbeda dari total pembayaran.
          Laba dan margin ringkasan hanya memakai penjualan yang HPP-nya tersedia ({money(compound.summary.coveredRevenue)} dari {money(compound.summary.revenue)}).
          Dokter mengikuti penanggung jawab kunjungan saat ini. Versi resmi tetap memakai ID saat racikan dibuat; metadata versi nonaktif dapat tidak tersedia.
          Nama dan satuan bahan mengikuti resep saat dibaca; label racikan ad hoc dapat berubah. Qty resep yang tidak valid ditampilkan kosong tanpa mengubah HPP invoice.
          Rincian bahan memakai HPP pemakaian historis yang ditautkan ke invoice. Jika histori belum tersedia, qty berasal dari resep tersimpan dan HPP bahan ditandai belum tersedia. Qty resep lama dapat berubah; nilai bahan tidak dihitung dari harga jual atau HPP stok saat ini.
          Nama racikan membuka induk penjualan jika tautannya tersimpan; ID resep dan ID bahan membuka sumber masing-masing sesuai hak akses. Tautan invoice mengunci ID invoice asal, bukan memilih invoice pengganti.
          Hanya baris dengan tautan ID resep yang dihitung. Rincian rekonsiliasi menampilkan racikan tanpa tautan resep atau HPP historis, dengan ID sumber dan alasan. Baris obat lama tanpa tautan barang/resep juga perlu diperiksa jika kunjungannya memiliki catatan racikan; ini belum membuktikan baris tersebut adalah racikan. Baris tanpa tautan tidak masuk total keuangan; HPP, laba, dan margin yang tidak diketahui tetap kosong. Tautan tidak dicocokkan lewat nama.
        </> : null}
      </div>
    </div> : null}
  </LaporanPage>;
}
