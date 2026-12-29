import { LaporanPage, KartuAngka, TabelKosong } from "@/components/LaporanPage";
import { BarUnduhLembar, NavLembar } from "@/components/LembarLaporan";
import { tanggalIndo } from "@/lib/followup";
import { bagiLembar } from "@/lib/laporan-sebulan";
import { hariIniWIB } from "@/lib/tanggal";
import { laporanDiminta } from "@/lib/report-gate";
import { muatPelangganTeratas } from "./data";

const PATH = "/laporan/pelanggan-teratas";
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

// Awal bulan berjalan (WIB) — default rentang yang paling sering dipakai.
function awalBulan(): string {
  return hariIniWIB().slice(0, 8) + "01";
}

export default async function PelangganTeratasPage({
  searchParams,
}: {
  searchParams: Promise<{ dari?: string; sampai?: string; tampil?: string; hal?: string }>;
}) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const dari = sp.dari || awalBulan();
  const sampai = sp.sampai || hariIniWIB();

  // A1 (meeting 12 Nov 2026): data baru ditarik setelah Tampilkan ditekan.
  const rows = siap ? await muatPelangganTeratas(dari, sampai) : [];
  const lembar = bagiLembar(rows, sp.hal);
  const params = { dari, sampai };

  const totalOmset = rows.reduce((a, r) => a + r.total, 0);
  const totalTrx = rows.reduce((a, r) => a + r.trx, 0);

  return (
    <LaporanPage
      siap={siap} unduhTampilan={!lembar.berhalaman} pilihKolom
      icon="ti-trophy" title="PELANGGAN TERATAS"
      desc="Peringkat pelanggan berdasarkan total belanja — petshop, online, klinik, dan faktur grosir digabung."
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
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={
        <KartuAngka items={[
          { label: "Pelanggan belanja", nilai: `${rows.length} orang` },
          { label: "Jumlah transaksi", nilai: `${totalTrx}x` },
          { label: "Total belanja", nilai: rp(totalOmset), warna: "#15803d" },
          { label: "Rata-rata per pelanggan", nilai: rp(rows.length ? totalOmset / rows.length : 0) },
        ]} />
      }
    >
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        {lembar.berhalaman && <BarUnduhLembar path={PATH} params={params} lembar={lembar} total={rows.length} satuan="pelanggan" />}
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th><th>Pelanggan</th><th style={{ width: 130 }}>No. HP</th>
                <th style={{ width: 90 }}>Golongan</th>
                <th style={{ width: 80, textAlign: "center" }}>Transaksi</th>
                <th style={{ width: 120, textAlign: "right" }}>Total belanja</th>
                <th style={{ width: 120, textAlign: "right" }}>Rata-rata</th>
                <th style={{ width: 110 }}>Terakhir</th>
              </tr>
            </thead>
            <tbody>
              {lembar.isi.map((r, n) => {
                const i = lembar.awal + n;
                return (
                <tr key={r.id}>
                  <td style={{ fontSize: 11, fontWeight: i < 3 ? 800 : 400, color: i < 3 ? "#b45309" : "var(--tm)" }}>{i + 1}</td>
                  <td style={{ fontSize: 11.5, fontWeight: 600 }}>{r.nama}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{r.hp}</td>
                  <td style={{ fontSize: 10.5 }}>{r.golongan}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{r.trx}x</td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{rp(r.total)}</td>
                  <td style={{ textAlign: "right", fontSize: 11, color: "var(--tm)" }}>{rp(r.total / r.trx)}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{r.terakhir ? tanggalIndo(r.terakhir) : "—"}</td>
                </tr>
                );
              })}
              {rows.length === 0 && <TabelKosong kolom={8} pesan="Belum ada transaksi di rentang tanggal ini." />}
            </tbody>
          </table>
        </div>
        <NavLembar path={PATH} params={params} lembar={lembar} />
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8, lineHeight: 1.6 }}>
          Tagihan klinik baru masuk setelah lunas, sedangkan struk kasir dan faktur grosir masuk sejak
          dokumennya terbit. Faktur grosir memakai tanggal fakturnya; faktur batal, faktur yang sudah
          diganti faktur koreksi, faktur saldo awal, dan faktur selisih stok opname tidak ikut.
        </div>
      </div>
    </LaporanPage>
  );
}
