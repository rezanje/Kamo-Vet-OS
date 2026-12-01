import Link from "next/link";
import { EmployeePicker } from "@/components/EmployeePicker";
import { LaporanPage, KartuAngka, TabelKosong } from "@/components/LaporanPage";
import { formatPosMoney } from "@/lib/pos-money";
import { hariIniWIB } from "@/lib/tanggal";
import {
  barisPerOrang, JENIS_PENJUAL, KANAL_PENJUAL, LABEL_KANAL_PENJUAL, LABEL_PERAN, PERAN_SEMUA,
} from "@/lib/laporan-tenaga-penjual";
import { laporanDiminta } from "@/lib/report-gate";
import { ambilOpsiFilterPenjual, ambilTenagaPenjual } from "./data";
import { bacaSaringan, labelPeran, olahLaporanPenjual, LABEL_TAMPILAN, TAMPILAN_PENJUAL, type ParamPenjual } from "./olah";

// Penjualan per Tenaga Penjual.
//
// Pertanyaan Andri (Okt 2026): "siapa yang menjual apa, di semua kanal". Versi lama
// hanya benar-benar membaca faktur reseller; sekarang laporannya membaca BARIS
// penjualan dari kasir petshop, tagihan klinik (termasuk baris rawat inap yang
// memang masuk ke tagihan kunjungan), dan faktur grosir sekaligus.
//
// Satu baris bisa punya dua pemilik: Dokter dan Non-dokter. Masing-masing dihitung
// penuh di kolom perannya; "Total perusahaan" menghitung baris itu sekali saja.

const rp = formatPosMoney;
const num = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const awalBulan = () => hariIniWIB().slice(0, 8) + "01";
const tanggalIndo = (t: string) =>
  new Date(`${t}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "2-digit", timeZone: "Asia/Jakarta" });

export default async function PenjualPage({
  searchParams,
}: {
  searchParams: Promise<ParamPenjual>;
}) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const dari = sp.dari || awalBulan();
  const sampai = sp.sampai || hariIniWIB();
  const { kanal, peran, jenis, tampilan } = bacaSaringan(sp);

  // A1: sebelum Tampilkan ditekan, hanya isian filter yang dibaca — tanpa baris penjualan.
  const opsi = await ambilOpsiFilterPenjual();
  const cabangId = opsi.cabangOptions.some((c) => c.id === sp.cabang_id) ? sp.cabang_id! : "";
  const data = siap
    ? await ambilTenagaPenjual({ dari, sampai, cabangId })
    : { ...opsi, rows: [], faktur: [], selisihDokumen: 0, returTanpaSumber: 0 };
  const karyawanId = data.karyawan.some((k) => k.id === sp.karyawan) ? sp.karyawan! : "";

  // Saringan & rumus bersama halaman dan unduhan (olah.ts) — angka layar = angka berkas.
  const { terpilih, orang, tanpaPenjual, total, barisRekap, perItem, perCabang, fakturTerpilih, labelOrang } =
    olahLaporanPenjual(data, { cabangId, kanal, peran, karyawanId, jenis, tampilan });
  const sisaFaktur = fakturTerpilih.reduce((jumlah, f) => jumlah + f.sisa, 0);
  // Rekap "faktur belum lunas per penjual" — permintaan Kamo Group 24 Agu 2026.
  const fakturPerPenjual = [...fakturTerpilih.reduce((peta, f) => {
    const kunci = f.penjualId ?? "";
    const baris = peta.get(kunci) ?? { penjualId: f.penjualId, faktur: 0, lunas: 0, belum: 0, nilai: 0, sisa: 0 };
    baris.faktur += 1;
    baris.nilai += f.nilai;
    baris.sisa += f.sisa;
    if (f.sisa > 0) baris.belum += 1; else baris.lunas += 1;
    return peta.set(kunci, baris);
  }, new Map<string, { penjualId: string | null; faktur: number; lunas: number; belum: number; nilai: number; sisa: number }>()).values()]
    .sort((a, b) => b.sisa - a.sisa || b.nilai - a.nilai);

  const KOLOM = 7 + KANAL_PENJUAL.length + JENIS_PENJUAL.length;
  const paramUnduh = new URLSearchParams(Object.entries({
    dari, sampai, cabang_id: cabangId, kanal, peran, karyawan: karyawanId, jenis, tampilan,
  }).filter(([, nilai]) => nilai)).toString();

  return (
    <LaporanPage
      siap={siap}
      // A3: unduhan dibentuk di server (lengkap, semua kombinasi filter), bukan disalin dari layar.
      unduhTampilan={false}
      pilihKolom
      icon="ti-user-dollar" title="PENJUALAN PER TENAGA PENJUAL"
      desc="Omzet per orang dari seluruh kanal — kasir petshop, tagihan klinik, dan faktur grosir — dipisah menurut peran Dokter dan Non-dokter pada tiap baris."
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
          <div style={{ minWidth: 170 }}>
            <label className="flab">Cabang</label>
            <select className="fi" name="cabang_id" defaultValue={cabangId}>
              <option value="">Semua cabang</option>
              {data.cabangOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 150 }}>
            <label className="flab">Kanal</label>
            <select className="fi" name="kanal" defaultValue={kanal}>
              <option value="">Semua kanal</option>
              {KANAL_PENJUAL.map((k) => <option key={k} value={k}>{LABEL_KANAL_PENJUAL[k]}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 150 }}>
            <label className="flab">Peran</label>
            <select className="fi" name="peran" defaultValue={peran}>
              <option value="">Semua peran</option>
              {PERAN_SEMUA.map((p) => <option key={p} value={p}>{LABEL_PERAN[p]}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 210 }}>
            <label className="flab" htmlFor="filter-karyawan">Karyawan</label>
            <EmployeePicker employees={data.karyawan} name="karyawan" inputId="filter-karyawan"
              defaultValue={karyawanId} placeholder="Semua karyawan — ketik nama…" ariaLabel="Karyawan" />
          </div>
          <div style={{ minWidth: 170 }}>
            <label className="flab">Tampilan</label>
            <select className="fi" name="tampilan" defaultValue={tampilan}>
              {TAMPILAN_PENJUAL.map((t) => <option key={t} value={t}>{LABEL_TAMPILAN[t]}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 140 }}>
            <label className="flab">Jenis</label>
            <select className="fi" name="jenis" defaultValue={jenis}>
              <option value="">Semua jenis</option>
              {JENIS_PENJUAL.map((j) => <option key={j} value={j}>{j}</option>)}
            </select>
          </div>
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={
        <KartuAngka items={[
          { label: "Tenaga penjual", nilai: `${orang.length} orang` },
          { label: "Total perusahaan (netto)", nilai: rp(total.netto), warna: "#15803d" },
          { label: "Omzet bruto", nilai: rp(total.bruto) },
          { label: "Diskon", nilai: total.diskon ? `− ${rp(total.diskon)}` : "—", warna: total.diskon ? "#b45309" : undefined },
          { label: "Transaksi", nilai: `${total.transaksi}x` },
          { label: "Baris penjualan", nilai: `${total.baris}` },
          { label: "Tanpa tenaga penjual", nilai: rp(tanpaPenjual?.netto ?? 0), warna: tanpaPenjual?.netto ? "#b45309" : undefined },
          ...KANAL_PENJUAL.map((k) => ({ label: LABEL_KANAL_PENJUAL[k], nilai: rp(total.perKanal[k]) })),
        ]} />
      }
    >
      <div className="no-print" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <span style={{ fontSize: 11, color: "var(--tm)" }}>Unduh lengkap (rekap per orang, rekap per item, rincian baris, faktur grosir; Tampilan per cabang menambah lembar rekap per cabang):</span>
        <a className="btn-def" style={{ fontSize: 11 }} href={`/laporan/penjual/unduh?${paramUnduh}`}>Excel</a>
        <a className="btn-def" style={{ fontSize: 11 }} href={`/laporan/penjual/unduh?${paramUnduh}&format=csv`}>CSV</a>
      </div>

      {data.pesanError && (
        <div className="crm-sec" role="alert" style={{ marginBottom: 12, color: "#b91c1c", fontSize: 12 }}>{data.pesanError}</div>
      )}

      <div className="crm-sec" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 8 }}>01 · REKAP PER TENAGA PENJUAL</div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1320 }}>
            <thead>
              <tr>
                <th style={{ minWidth: 170 }}>Tenaga penjual</th>
                <th style={{ width: 140 }}>Peran</th>
                <th style={{ width: 70, textAlign: "center" }}>Transaksi</th>
                <th style={{ width: 60, textAlign: "center" }}>Baris</th>
                <th style={{ width: 70, textAlign: "center" }}>Qty</th>
                {KANAL_PENJUAL.map((k) => <th key={k} style={{ width: 115, textAlign: "right" }}>{LABEL_KANAL_PENJUAL[k]}</th>)}
                {JENIS_PENJUAL.map((j) => <th key={j} style={{ width: 105, textAlign: "right" }}>{j}</th>)}
                <th style={{ width: 120, textAlign: "right" }}>Bruto</th>
                <th style={{ width: 110, textAlign: "right" }}>Diskon</th>
                <th style={{ width: 130, textAlign: "right" }}>Netto</th>
              </tr>
            </thead>
            <tbody>
              {barisRekap.map((r) => (
                <tr key={r.employeeId ?? "tanpa-penjual"}>
                  <td style={{ fontSize: 11.5, fontWeight: 600 }}>{labelOrang(r.employeeId)}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>
                    {labelPeran(r.peran)}
                  </td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{r.transaksi}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{r.baris}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{num(r.qty)}</td>
                  {KANAL_PENJUAL.map((k) => (
                    <td key={k} style={{ textAlign: "right", fontSize: 11, color: r.perKanal[k] ? "var(--tm)" : "var(--td)" }}>
                      {r.perKanal[k] ? rp(r.perKanal[k]) : "—"}
                    </td>
                  ))}
                  {JENIS_PENJUAL.map((j) => (
                    <td key={j} style={{ textAlign: "right", fontSize: 11, color: r.perJenis[j] ? "var(--tm)" : "var(--td)" }}>
                      {r.perJenis[j] ? rp(r.perJenis[j]) : "—"}
                    </td>
                  ))}
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.bruto)}</td>
                  <td style={{ textAlign: "right", fontSize: 11, color: r.diskon ? "#b45309" : "var(--td)" }}>
                    {r.diskon ? `− ${rp(r.diskon)}` : "—"}
                  </td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{rp(r.netto)}</td>
                </tr>
              ))}
              {barisRekap.length === 0 && (
                <TabelKosong kolom={KOLOM} pesan="Belum ada baris penjualan pada saringan ini." />
              )}
            </tbody>
            <tfoot>
              <tr>
                <td style={{ fontSize: 11.5, fontWeight: 800 }}>Total perusahaan</td>
                <td style={{ fontSize: 10, color: "var(--tm)" }}>tiap baris 1x</td>
                <td style={{ textAlign: "center", fontSize: 11, fontWeight: 700 }}>{total.transaksi}</td>
                <td style={{ textAlign: "center", fontSize: 11, fontWeight: 700 }}>{total.baris}</td>
                <td style={{ textAlign: "center", fontSize: 11, fontWeight: 700 }}>{num(total.qty)}</td>
                {KANAL_PENJUAL.map((k) => (
                  <td key={k} style={{ textAlign: "right", fontSize: 11, fontWeight: 700 }}>{rp(total.perKanal[k])}</td>
                ))}
                {JENIS_PENJUAL.map((j) => (
                  <td key={j} style={{ textAlign: "right", fontSize: 11, fontWeight: 700 }}>{rp(total.perJenis[j])}</td>
                ))}
                <td style={{ textAlign: "right", fontSize: 11, fontWeight: 700 }}>{rp(total.bruto)}</td>
                <td style={{ textAlign: "right", fontSize: 11, fontWeight: 700 }}>{total.diskon ? `− ${rp(total.diskon)}` : "—"}</td>
                <td style={{ textAlign: "right", fontSize: 12, fontWeight: 800, color: "#15803d" }}>{rp(total.netto)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8, lineHeight: 1.6 }}>
          <b>Satu baris bisa punya dua pemilik.</b> Sejak atribusi per baris, tiap baris
          mencatat Dokter dan Non-dokter yang mengerjakannya. Baris berdua dihitung PENUH
          untuk masing-masing orang di kolom perannya, jadi jumlah seluruh baris orang di
          tabel ini boleh lebih besar dari &quot;Total perusahaan&quot;. Baris Total
          perusahaan menghitung setiap baris penjualan tepat satu kali — itulah angka yang
          dibandingkan dengan laporan omzet.<br />
          Dokumen lama yang belum punya atribusi per baris memakai isian penjual lama
          (&quot;Penjual SKU&quot;, kasir struk, pembuat faktur grosir) dengan peran
          &quot;{LABEL_PERAN.Penjual}&quot;. Tagihan klinik lama tanpa isian itu jatuh ke
          dokter penanggung jawab kunjungannya, dihitung sebagai peran Dokter.<br />
          Baris yang tidak punya pemilik sama sekali masuk baris &quot;Tanpa tenaga penjual&quot;.
          {data.returTanpaSumber > 0 && <> Ada retur senilai {rp(data.returTanpaSumber)} yang
          baris asalnya tidak bisa dipastikan; pemiliknya tidak ditebak dan ikut ke baris itu.</>}
          {data.selisihDokumen > 0 && <> Sebesar {rp(data.selisihDokumen)} dari total dokumen
          tidak melekat pada baris mana pun (pajak atau biaya kepala dokumen), jadi tidak
          dinisbahkan ke siapa pun.</>}
        </div>
      </div>

      {tampilan === "rekap-cabang" ? (
      <div className="crm-sec" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 8 }}>02 · REKAP PER TENAGA PENJUAL → PER CABANG → PER ITEM</div>
        {perCabang.length === 0 && <div style={{ fontSize: 11, color: "var(--td)" }}>Belum ada baris penjualan pada saringan ini.</div>}
        {perCabang.map((orangCabang) => (
          <div key={orangCabang.employeeId ?? "tanpa-penjual"} style={{ marginBottom: 18 }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 2 }}>
              {labelOrang(orangCabang.employeeId)}
              <span style={{ fontSize: 10.5, fontWeight: 500, color: "var(--tm)", marginLeft: 8 }}>{labelPeran(orangCabang.peran)}</span>
            </div>
            <div style={{ overflowX: "auto", marginBottom: 8 }}>
              <table className="tbl" style={{ minWidth: 460, maxWidth: 640 }} aria-label={`Ringkasan per cabang ${labelOrang(orangCabang.employeeId)}`}>
                <thead>
                  <tr>
                    <th>Cabang</th>
                    <th style={{ width: 90, textAlign: "center" }}>Transaksi</th>
                    <th style={{ width: 150, textAlign: "right" }}>Netto</th>
                  </tr>
                </thead>
                <tbody>
                  {orangCabang.cabang.map((c) => (
                    <tr key={c.cabangId ?? `nama:${c.cabang}`}>
                      <td style={{ fontSize: 11, fontWeight: 600 }}>{c.cabang}</td>
                      <td style={{ textAlign: "center", fontSize: 11 }}>{c.transaksi}</td>
                      <td style={{ textAlign: "right", fontSize: 11 }}>{rp(c.netto)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td style={{ fontSize: 11, fontWeight: 800 }}>Total semua cabang</td>
                    <td style={{ textAlign: "center", fontSize: 11, fontWeight: 700 }}>{orangCabang.total.transaksi}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 800 }}>{rp(orangCabang.total.netto)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 900 }}>
                <thead>
                  <tr>
                    <th style={{ width: 100 }}>Kode</th>
                    <th>Item</th>
                    <th style={{ width: 80 }}>Jenis</th>
                    <th style={{ width: 70 }}>Satuan</th>
                    <th style={{ width: 80, textAlign: "right" }}>Qty</th>
                    <th style={{ width: 70, textAlign: "right" }}>Retur</th>
                    <th style={{ width: 75, textAlign: "center" }}>Transaksi</th>
                    <th style={{ width: 130, textAlign: "right" }}>Netto</th>
                  </tr>
                </thead>
                {orangCabang.cabang.map((c) => (
                  <tbody key={c.cabangId ?? `nama:${c.cabang}`}>
                    <tr>
                      <td colSpan={8} style={{ fontSize: 11.5, fontWeight: 800, background: "var(--bg2, #f3f4f6)" }}>Cabang {c.cabang}</td>
                    </tr>
                    {c.item.map((r) => (
                      <tr key={r.kunci}>
                        <td style={{ fontSize: 10.5, fontFamily: "monospace" }}>{r.kode || "—"}</td>
                        <td style={{ fontSize: 11 }}>{r.item}</td>
                        <td style={{ fontSize: 10.5 }}>{r.jenis}</td>
                        <td style={{ fontSize: 10.5 }}>{r.satuan || "—"}</td>
                        <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{num(r.qty)}</td>
                        <td style={{ textAlign: "right", fontSize: 10.5, color: r.qtyRetur ? "#b91c1c" : "var(--td)" }}>{r.qtyRetur ? num(r.qtyRetur) : "—"}</td>
                        <td style={{ textAlign: "center", fontSize: 11 }}>{r.transaksi}</td>
                        <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.netto)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td colSpan={4} style={{ fontSize: 11, fontWeight: 700 }}>Subtotal {c.cabang}</td>
                      <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{num(c.qty)}</td>
                      <td style={{ textAlign: "right", fontSize: 10.5 }}>{c.qtyRetur ? num(c.qtyRetur) : "—"}</td>
                      <td style={{ textAlign: "center", fontSize: 11, fontWeight: 700 }}>{c.transaksi}</td>
                      <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{rp(c.netto)}</td>
                    </tr>
                  </tbody>
                ))}
                <tfoot>
                  <tr>
                    <td colSpan={4} style={{ fontSize: 11.5, fontWeight: 800 }}>Total {labelOrang(orangCabang.employeeId)} (semua cabang)</td>
                    <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 800 }}>{num(orangCabang.total.qty)}</td>
                    <td style={{ textAlign: "right", fontSize: 10.5 }}>{orangCabang.total.qtyRetur ? num(orangCabang.total.qtyRetur) : "—"}</td>
                    <td style={{ textAlign: "center", fontSize: 11, fontWeight: 800 }}>{orangCabang.total.transaksi}</td>
                    <td style={{ textAlign: "right", fontSize: 12, fontWeight: 800, color: "#15803d" }}>{rp(orangCabang.total.netto)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        ))}
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8, lineHeight: 1.6 }}>
          Cabang diambil dari dokumen penjualannya (struk, tagihan klinik, faktur), bukan dari data karyawan: satu orang bisa
          punya penjualan di beberapa cabang. Tiap cabang berisi rekap per item A-Z dengan subtotalnya; &quot;Total semua cabang&quot;
          sama dengan baris orang itu di rekap per tenaga penjual (01). Pilih satu karyawan dan &quot;Semua cabang&quot; untuk
          melihat satu orang di semua cabang sekaligus. Qty = terjual dikurangi retur; item sama dengan satuan berbeda ditulis
          terpisah, jadi jumlah qty antar-satuan hanya penunjuk.
        </div>
      </div>
      ) : tampilan === "rekap-item" ? (
      <div className="crm-sec" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 8 }}>02 · REKAP PER TENAGA PENJUAL → PER ITEM</div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1100 }}>
            <thead>
              <tr>
                <th style={{ minWidth: 170 }}>Tenaga penjual</th>
                <th style={{ width: 130 }}>Peran</th>
                <th style={{ width: 100 }}>Kode</th>
                <th>Item</th>
                <th style={{ width: 80 }}>Jenis</th>
                <th style={{ width: 70 }}>Satuan</th>
                <th style={{ width: 80, textAlign: "right" }}>Qty</th>
                <th style={{ width: 70, textAlign: "right" }}>Retur</th>
                <th style={{ width: 75, textAlign: "center" }}>Transaksi</th>
                <th style={{ width: 130, textAlign: "right" }}>Netto</th>
              </tr>
            </thead>
            <tbody>
              {perItem.map((r) => (
                <tr key={`${r.employeeId ?? "tanpa"}:${r.kunci}`}>
                  <td style={{ fontSize: 11, fontWeight: 600 }}>{labelOrang(r.employeeId)}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{labelPeran(r.peran)}</td>
                  <td style={{ fontSize: 10.5, fontFamily: "monospace" }}>{r.kode || "—"}</td>
                  <td style={{ fontSize: 11 }}>{r.item}</td>
                  <td style={{ fontSize: 10.5 }}>{r.jenis}</td>
                  <td style={{ fontSize: 10.5 }}>{r.satuan || "—"}</td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{num(r.qty)}</td>
                  <td style={{ textAlign: "right", fontSize: 10.5, color: r.qtyRetur ? "#b91c1c" : "var(--td)" }}>{r.qtyRetur ? num(r.qtyRetur) : "—"}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{r.transaksi}</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.netto)}</td>
                </tr>
              ))}
              {perItem.length === 0 && <TabelKosong kolom={10} pesan="Belum ada baris penjualan pada saringan ini." />}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8, lineHeight: 1.6 }}>
          Qty = jumlah terjual dikurangi retur/refund item yang sama dalam periode. Item yang sama dengan
          satuan berbeda (mis. 1KG dan 1/2KG) ditulis terpisah. Baris yang dikerjakan Dokter dan Non-dokter
          dihitung penuh untuk masing-masing orang, sama seperti rekap per orang di atas. Ini rekap
          kinerja — nilai komisi tetap mengikuti laporan Komisi (berbasis tanggal pelunasan).
        </div>
      </div>
      ) : (
      <div className="crm-sec" style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 8 }}>02 · RINCIAN BARIS PER ORANG</div>
        {barisRekap.length === 0 && <div style={{ fontSize: 11, color: "var(--td)" }}>Belum ada baris penjualan pada saringan ini.</div>}
        {barisRekap.map((r) => {
          const rincian = barisPerOrang(terpilih, r.employeeId);
          return (
            <details key={r.employeeId ?? "tanpa-penjual"} style={{ marginBottom: 8 }}>
              <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 700, display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span>{labelOrang(r.employeeId)}</span>
                <span style={{ fontWeight: 600, color: "var(--tm)" }}>{rincian.length} baris · {rp(r.netto)}</span>
              </summary>
              <div style={{ overflowX: "auto", marginTop: 8 }}>
                <table className="tbl" style={{ minWidth: 980 }}>
                  <thead>
                    <tr>
                      <th style={{ width: 80 }}>Tanggal</th>
                      <th style={{ width: 150 }}>Dokumen</th>
                      <th style={{ width: 80 }}>Kanal</th>
                      <th style={{ width: 110 }}>Peran</th>
                      <th>Pelanggan</th>
                      <th style={{ width: 110 }}>Pasien</th>
                      <th>Item</th>
                      <th style={{ width: 80 }}>Jenis</th>
                      <th style={{ width: 60, textAlign: "center" }}>Qty</th>
                      <th style={{ width: 120, textAlign: "right" }}>Nilai netto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rincian.map(({ baris, peran }) => (
                      <tr key={baris.id}>
                        <td style={{ fontSize: 10.5 }}>{tanggalIndo(baris.tanggal)}</td>
                        <td style={{ fontSize: 10.5, fontFamily: "monospace", fontWeight: 600 }}>
                          <Link href={baris.href} style={{ color: "#2563eb", textDecoration: "none" }}>{baris.dokumen}</Link>
                        </td>
                        <td style={{ fontSize: 10.5 }}>{baris.kanal}</td>
                        <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{peran ? LABEL_PERAN[peran] : "—"}</td>
                        <td style={{ fontSize: 10.5 }}>{baris.pelanggan}</td>
                        <td style={{ fontSize: 10.5 }}>{baris.pasien}</td>
                        <td style={{ fontSize: 10.5 }}>{baris.item}</td>
                        <td style={{ fontSize: 10.5 }}>{baris.jenis}</td>
                        <td style={{ textAlign: "center", fontSize: 10.5 }}>{num(baris.qty)}</td>
                        <td style={{ textAlign: "right", fontSize: 11, fontWeight: 700, color: baris.retur ? "#b91c1c" : undefined }}>
                          {rp(baris.netto)}
                        </td>
                      </tr>
                    ))}
                    {rincian.length === 0 && <TabelKosong kolom={10} pesan="Tidak ada baris." />}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
      </div>
      )}

      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <div style={{ fontSize: 11.5, fontWeight: 700, marginBottom: 8 }}>03 · FAKTUR GROSIR BELUM LUNAS PER PENJUAL</div>
        <div style={{ overflowX: "auto", marginBottom: 12 }}>
          <table className="tbl" style={{ minWidth: 700 }}>
            <thead>
              <tr>
                <th>Penjual</th>
                <th style={{ width: 70, textAlign: "center" }}>Faktur</th>
                <th style={{ width: 70, textAlign: "center" }}>Lunas</th>
                <th style={{ width: 90, textAlign: "center" }}>Belum lunas</th>
                <th style={{ width: 140, textAlign: "right" }}>Nilai faktur</th>
                <th style={{ width: 140, textAlign: "right" }}>Belum tertagih</th>
              </tr>
            </thead>
            <tbody>
              {fakturPerPenjual.map((r) => (
                <tr key={r.penjualId ?? "tanpa-penjual"}>
                  <td style={{ fontSize: 11.5, fontWeight: 600 }}>{labelOrang(r.penjualId)}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{r.faktur}</td>
                  <td style={{ textAlign: "center", fontSize: 11, color: "#15803d" }}>{r.lunas}</td>
                  <td style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color: r.belum ? "#b91c1c" : "var(--td)" }}>{r.belum}</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.nilai)}</td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700, color: r.sisa ? "#b91c1c" : "var(--td)" }}>
                    {r.sisa ? rp(r.sisa) : "lunas semua"}
                  </td>
                </tr>
              ))}
              {fakturPerPenjual.length === 0 && <TabelKosong kolom={6} pesan="Belum ada faktur grosir pada rentang ini." />}
            </tbody>
          </table>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th style={{ width: 150 }}>No. faktur</th>
                <th style={{ width: 95 }}>Tanggal</th>
                <th>Penjual</th>
                <th style={{ width: 130, textAlign: "right" }}>Nilai</th>
                <th style={{ width: 130, textAlign: "right" }}>Dibayar</th>
                <th style={{ width: 130, textAlign: "right" }}>Sisa</th>
              </tr>
            </thead>
            <tbody>
              {fakturTerpilih.map((f) => (
                <tr key={f.id}>
                  <td style={{ fontSize: 10.5, fontFamily: "monospace", fontWeight: 600 }}>
                    <Link href={`/penjualan/faktur/${f.id}`} style={{ color: "#2563eb", textDecoration: "none" }}>{f.no_faktur}</Link>
                  </td>
                  <td style={{ fontSize: 10.5 }}>{tanggalIndo(f.tanggal)}</td>
                  <td style={{ fontSize: 11 }}>{labelOrang(f.penjualId)}</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(f.nilai)}</td>
                  <td style={{ textAlign: "right", fontSize: 11, color: f.dibayar ? "#15803d" : "var(--td)" }}>{f.dibayar ? rp(f.dibayar) : "—"}</td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700, color: f.sisa ? "#b91c1c" : "var(--td)" }}>
                    {f.sisa ? rp(f.sisa) : "lunas"}
                  </td>
                </tr>
              ))}
              {fakturTerpilih.length === 0 && <TabelKosong kolom={6} pesan="Belum ada faktur grosir pada rentang ini." />}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} style={{ fontSize: 11, fontWeight: 700 }}>Belum tertagih</td>
                <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 800, color: sisaFaktur ? "#b91c1c" : "#15803d" }}>{rp(sisaFaktur)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8, lineHeight: 1.6 }}>
          Dokumen yang dihitung sama persis dengan laporan omzet: struk batal dan rencana
          bayar yang belum diselesaikan, tagihan klinik yang dibatalkan, serta faktur grosir
          batal / pengganti / saldo awal / selisih stok opname tidak ikut. Retur penjualan
          dikurangkan dari struk asalnya berapa pun tanggal returnya, sama seperti Rincian
          Penjualan per Transaksi.<br />
          Tagihan klinik dihitung sejak tanggal terbitnya (akrual), bukan tanggal pelunasan —
          laporan Komisi memakai tanggal pelunasan, jadi bulan yang sama bisa menunjuk angka
          berbeda. Nilai faktur grosir di tabel omzet per orang memakai DPP (sebelum PPN),
          karena PPN bukan omzet penjual. Potongan kepala dokumen dibagi proporsional ke
          tiap baris dengan rumus yang sama persis dengan laporan Komisi.
        </div>
      </div>
    </LaporanPage>
  );
}
