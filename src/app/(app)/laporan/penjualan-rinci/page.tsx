import { formatPosMoney } from "@/lib/pos-money";
import Link from "next/link";
import { LaporanPage, KartuAngka, TabelKosong } from "@/components/LaporanPage";
import { BarUnduhLembar, NavLembar } from "@/components/LembarLaporan";
import { hariIniWIB } from "@/lib/tanggal";
import { KANAL_SEMUA, LABEL_KANAL, type Kanal } from "@/lib/laporan-transaksi";
import { bagiLembar } from "@/lib/laporan-sebulan";
import { laporanDiminta } from "@/lib/report-gate";
import { muatPenjualanRinci } from "./data";

// Rincian penjualan PER DOKUMEN (per struk / per invoice) — pelengkap laporan
// "Penjualan per Kasir" yang hanya menampilkan rekap per orang. Sebelum halaman ini
// ada, satu-satunya jalan melihat struk satuan adalah lewat layar Retur Penjualan.

const PATH = "/laporan/penjualan-rinci";
const rp = formatPosMoney;
const jam = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "2-digit", month: "short", year: "2-digit",
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
  });

const awalBulan = () => hariIniWIB().slice(0, 8) + "01";
const tanggalDokumen = (t: string) =>
  new Date(`${t}T00:00:00+07:00`).toLocaleDateString("id-ID", {
    day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Jakarta",
  });

const BADGE: Record<Kanal, { cls: string; style?: React.CSSProperties }> = {
  POS: { cls: "bge g" },
  Online: { cls: "bge", style: { background: "#fff1eb", color: "#ea580c" } },
  Klinik: { cls: "bge b" },
  Grosir: { cls: "bge", style: { background: "#f1f0ff", color: "#6d28d9" } },
};

export default async function PenjualanRinciPage({
  searchParams,
}: {
  searchParams: Promise<{ dari?: string; sampai?: string; cabang?: string; cabang_id?: string; kanal?: string; tampil?: string; hal?: string }>;
}) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const dari = sp.dari || awalBulan();
  const sampai = sp.sampai || hariIniWIB();
  const cabang = sp.cabang || "";
  const cabangId = sp.cabang_id || "";
  const kanal = sp.kanal || "";

  const { rows, cabangList, totalOmzet, totalRetur, totalFee, totalRefundedFee, perKanal } = await muatPenjualanRinci({ dari, sampai, cabang, cabangId, kanal }, siap);
  // Sebulan semua cabang barisnya sangat banyak: layarnya dibagi halaman, angka ringkasan dan Excel tetap dari semua baris.
  const lembar = bagiLembar(rows, sp.hal);
  const params = { dari, sampai, ...(cabang ? { cabang } : {}), ...(cabangId ? { cabang_id: cabangId } : {}), ...(kanal ? { kanal } : {}) };

  return (
    <LaporanPage
      siap={siap} unduhTampilan={!lembar.berhalaman} pilihKolom
      icon="ti-list-details" title="RINCIAN PENJUALAN PER TRANSAKSI"
      desc="Semua struk kasir, order online, invoice klinik, dan faktur penjualan grosir dalam satu daftar. Klik nomornya untuk melihat isi transaksi."
      filter={
        <>
          <div>
            <label className="flab">Dari tanggal</label>
            <input className="fi" type="date" name="dari" defaultValue={dari} />
          </div>
          <div>
            <label className="flab">Sampai tanggal</label>
            <input className="fi" type="date" name="sampai" defaultValue={sampai} />
          </div>
          <div style={{ minWidth: 190 }}>
            <label className="flab">Cabang</label>
            {cabangId ? <>
              <input type="hidden" name="cabang_id" value={cabangId}/>
              <div>{cabangList.find(b=>b.id===cabangId)?.name ?? rows[0]?.cabang ?? "Cabang tidak tersedia"}</div>
              <Link href={`/laporan/transaksi-cabang?${new URLSearchParams({dari,sampai,...(kanal?{kanal}:{})})}`}>Ganti cabang / semua cabang</Link>
            </> : <>
            <select className="fi" name="cabang" defaultValue={cabang}>
              <option value="">Semua cabang</option>
              {(cabangList ?? []).map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
            </>}
          </div>
          <div style={{ minWidth: 140 }}>
            <label className="flab">Jenis</label>
            <select className="fi" name="kanal" defaultValue={kanal}>
              <option value="">Semua jenis</option>
              {KANAL_SEMUA.map((k) => <option key={k} value={k}>{LABEL_KANAL[k]}</option>)}
            </select>
          </div>
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={
        <KartuAngka items={[
          { label: "Jumlah transaksi", nilai: `${rows.length}x` },
          { label: "Nilai sebelum fee", nilai: rp(totalOmzet - totalFee) },
          { label: "Fee merchant", nilai: rp(totalFee) },
          { label: "Total tagihan", nilai: rp(totalOmzet) },
          { label: "Retur", nilai: totalRetur ? `− ${rp(totalRetur)}` : "—", warna: totalRetur ? "#b91c1c" : undefined },
          { label: "Retur fee", nilai: totalRefundedFee ? `− ${rp(totalRefundedFee)}` : "—" },
          { label: "Tagihan bersih", nilai: rp(totalOmzet - totalRetur), warna: "#15803d" },
          ...KANAL_SEMUA.map((k) => ({ label: LABEL_KANAL[k], nilai: rp(perKanal(k)) })),
        ]} />
      }
    >
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        {lembar.berhalaman && <BarUnduhLembar path={PATH} params={params} lembar={lembar} total={rows.length} satuan="transaksi" />}
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1200 }}>
            <thead>
              <tr>
                <th style={{ width: 160 }}>No. Dokumen</th>
                <th style={{ width: 130 }}>Waktu</th>
                <th style={{ width: 80 }}>Jenis</th>
                <th>Cabang</th>
                <th>Pelanggan</th>
                <th style={{ width: 110 }}>Pembayaran</th>
                <th style={{ width: 90, textAlign: "center" }}>Status</th>
                <th style={{ width: 120, textAlign: "right" }}>Nilai sebelum fee</th>
                <th style={{ width: 110, textAlign: "right" }}>Fee merchant</th>
                <th style={{ width: 110, textAlign: "right" }}>Retur</th>
                <th style={{ width: 100, textAlign: "right" }}>Retur fee</th>
                <th style={{ width: 120, textAlign: "right" }}>Total bersih</th>
                {/* Opsional: tersembunyi sampai dipilih di "Pilih kolom laporan" (lihat report-columns.ts). */}
                <th data-report-optional="true" style={{ width: 130 }}>Kasir</th>
              </tr>
            </thead>
            <tbody>
              {lembar.isi.map((r) => (
                <tr key={`${r.kanal}-${r.id}`}>
                  <td style={{ fontFamily: "monospace", fontSize: 10.5, fontWeight: 600 }}>
                    <Link href={r.href} style={{ color: "#2563eb", textDecoration: "none" }}>{r.nomor}</Link>
                  </td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{r.hanyaTanggal ? tanggalDokumen(r.waktu.slice(0, 10)) : jam(r.waktu)}</td>
                  <td>
                    <span className={BADGE[r.kanal].cls} style={{ fontSize: 9, ...BADGE[r.kanal].style }}>{r.kanal}</span>
                  </td>
                  <td style={{ fontSize: 11 }}>{r.cabang}</td>
                  <td style={{ fontSize: 11 }}>{r.pelanggan}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{r.metode}</td>
                  <td style={{ textAlign: "center", fontSize: 10 }}>
                    <span className={`bge ${r.status === "Lunas" || r.status === "Cair" ? "g" : "r"}`} style={{ fontSize: 9 }}>
                      {r.status}
                    </span>
                  </td>
                  <td style={{ textAlign: "right", fontSize: 10.5 }}>{rp(r.merchandise)}</td>
                  <td style={{ textAlign: "right", fontSize: 10.5 }}>{rp(r.merchantFee)}</td>
                  <td style={{ textAlign: "right", fontSize: 10.5, color: r.retur ? "#b91c1c" : "var(--td)" }}>
                    {r.retur ? `− ${rp(r.retur)}` : "—"}
                  </td>
                  <td style={{ textAlign: "right", fontSize: 10.5 }}>{r.refundedFee ? `− ${rp(r.refundedFee)}` : "—"}</td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>
                    {rp(r.total - r.retur)}
                    {r.retur > 0 && (
                      <div style={{ fontSize: 9, fontWeight: 400, color: "var(--td)" }}>dari {rp(r.total)}</div>
                    )}
                  </td>
                  <td style={{ fontSize: 11 }}>{r.kasir}</td>
                </tr>
              ))}
              {rows.length === 0 && <TabelKosong kolom={13} pesan="Belum ada transaksi di rentang tanggal ini." />}
            </tbody>
          </table>
        </div>
        <NavLembar path={PATH} params={params} lembar={lembar} />
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8 }}>
          Invoice klinik yang dibatalkan tidak ditampilkan. Order online berstatus &quot;Belum cair&quot;
          berarti dananya masih ditahan marketplace. Struk yang sebagian barangnya dikembalikan tampil
          dengan nilai bersihnya — retur dihitung berapa pun tanggal returnya. Fee merchant POS
          ditampilkan terpisah dari nilai belanja. Retur sudah termasuk retur fee; total bersih
          dan angka per jenis tetap menunjukkan uang setelah retur.<br />
          Faktur grosir memakai tanggal faktur, bukan jam pengetikannya, dan ikut dihitung sejak
          fakturnya terbit walau pembayarannya belum masuk. Faktur batal, faktur yang sudah diganti
          faktur koreksi, faktur saldo awal, dan faktur selisih stok dari opname tidak ditampilkan.
        </div>
      </div>
    </LaporanPage>
  );
}
