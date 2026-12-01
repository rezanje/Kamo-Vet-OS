import Link from "next/link";
import { LaporanPage, KartuAngka, TabelKosong } from "@/components/LaporanPage";
import { hariIniWIB } from "@/lib/tanggal";
import { ambilOpsiCabangPenjualanBarang, ambilPenjualanBarang, waktuWIB } from "./data";
import { denganTampil, laporanDiminta } from "@/lib/report-gate";
import { normalizeReportColumns } from "@/lib/report-columns";
import { jenisLaporan, SEMUA_JENIS_KLINIK } from "@/lib/laporan-penjualan-barang";
import { barisTabelRingkasan, pilihanRingkasan, ringkasItem } from "@/lib/laporan-kategori-penjualan";
import { KANAL_SEMUA, type Kanal } from "@/lib/laporan-transaksi";
import { uniqueOptionLabels } from "@/lib/branch-display";

const rupiah = (value: number) => `Rp ${Math.round(value).toLocaleString("id-ID")}`;
const UKURAN_HALAMAN_TAMPILAN = 100;

export default async function LaporanPenjualanBarangPage({ searchParams }: {
  searchParams: Promise<{ dari?: string; sampai?: string; kanal?: string; jenis?: string; q?: string; cabang_id?: string; pelaksana_id?: string; kategori?: string; kolom?: string; halaman?: string; tampil?: string; ringkasan?: string }>;
}) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const hariIni = hariIniWIB();
  const dari = sp.dari || `${hariIni.slice(0, 8)}01`;
  const sampai = sp.sampai || hariIni;
  const kanal = (KANAL_SEMUA as string[]).includes(sp.kanal ?? "") ? sp.kanal! : "Klinik";
  const jenis = jenisLaporan(kanal, sp.jenis);
  const q = (sp.q ?? "").trim().slice(0, 120);
  const cabangId = (sp.cabang_id ?? "").slice(0, 80);
  const pelaksanaId = (sp.pelaksana_id ?? "").slice(0, 80);
  const kategori = (sp.kategori ?? "").trim().slice(0, 80);
  const tampilRingkasan = pilihanRingkasan(sp.ringkasan);
  const halamanDiminta = Number(sp.halaman);
  const halaman = Number.isSafeInteger(halamanDiminta) && halamanDiminta > 0 ? halamanDiminta : 1;
  let kolom = "";
  try { kolom = normalizeReportColumns(sp.kolom ?? null); } catch { /* Invalid URL choices stay visible in the column editor. */ }
  // A1 (meeting 12 Nov 2026): sebelum Tampilkan ditekan hanya daftar cabang yang dibaca —
  // baris penjualan, kategori, dan pelaksana baru ditarik setelahnya. Cabang yang dipilih
  // (dan ada di daftar cabang yang boleh diakses) ikut disaring di query.
  const cabangAkses = await ambilOpsiCabangPenjualanBarang();
  const cabangTerdaftar = !!cabangId && cabangAkses.some((branch) => branch.id === cabangId);
  const data: Awaited<ReturnType<typeof ambilPenjualanBarang>> = siap
    ? await ambilPenjualanBarang({
      dari, sampai, kanal: kanal as Kanal, jenis, q, cabangId, pelaksanaId, ...(kategori ? { kategori } : {}),
      saringCabangDiQuery: cabangTerdaftar,
    })
    : {
      rows: [], cabangOptions: [], pelaksanaOptions: [], pesanError: "", nilaiTotal: 0, qtyTotal: 0,
      ringkasan: { groups: [], totalQty: 0, totalNilai: 0, totalBaris: 0 }, kategoriOptions: [],
    };
  const { rows: terpilih, pelaksanaOptions = [], pesanError, nilaiTotal, qtyTotal, ringkasan, kategoriOptions } = data;
  // Pilihan cabang = cabang yang boleh diakses + cabang yang muncul di data (mis. cabang
  // nonaktif yang masih punya transaksi di rentang ini).
  const cabangOptions = [...new Map([...cabangAkses, ...data.cabangOptions].map((branch) => [branch.id, branch] as const)).values()]
    .sort((a, b) => a.name.localeCompare(b.name, "id") || a.id.localeCompare(b.id));
  const labelCabang = uniqueOptionLabels(cabangOptions, (branch) => branch.name);
  const labelPelaksana = uniqueOptionLabels(pelaksanaOptions, (person) => person.nama);
  const banyakHalaman = Math.max(1, Math.ceil(terpilih.length / UKURAN_HALAMAN_TAMPILAN));
  const halamanAktif = Math.min(halaman, banyakHalaman);
  const terlihat = terpilih.slice((halamanAktif - 1) * UKURAN_HALAMAN_TAMPILAN, halamanAktif * UKURAN_HALAMAN_TAMPILAN);
  const tautanHalaman = (nomor: number) => {
    const params = new URLSearchParams({ dari, sampai, kanal, jenis, q, cabang_id: cabangId, pelaksana_id: pelaksanaId, kategori, halaman: String(nomor) });
    if (tampilRingkasan === "item") params.set("ringkasan", "item");
    if (kolom) params.set("kolom", kolom);
    return denganTampil(`/laporan/penjualan-barang?${params}`);
  };
  const csvParams = new URLSearchParams({ dari, sampai, kanal, jenis, q, cabang_id: cabangId, pelaksana_id: pelaksanaId, kategori });
  if (tampilRingkasan === "item") csvParams.set("ringkasan", "item");
  const perItem = tampilRingkasan === "item" ? ringkasItem(terpilih) : null;

  return (
    <LaporanPage
      siap={siap}
      unduhTampilan={false}
      pilihKolom
      icon="ti-list-details" title="RINCIAN PENJUALAN PER BARANG"
      desc="Setiap barang, obat, jasa, dan racikan yang tercatat pada struk, invoice klinik, atau faktur penjualan grosir. Bawaan: racikan klinik bulan ini."
      filter={<>
        <div><label className="flab">Dari tanggal</label><input className="fi" type="date" name="dari" defaultValue={dari} /></div>
        <div><label className="flab">Sampai tanggal</label><input className="fi" type="date" name="sampai" defaultValue={sampai} /></div>
        <div><label className="flab">Sumber</label><select className="fi" name="kanal" defaultValue={kanal}>
          <option value="Klinik">Klinik</option><option value="POS">Kasir</option><option value="Online">Online</option>
          <option value="Grosir">Grosir (Faktur Penjualan)</option>
        </select></div>
        <div><label className="flab">Cabang</label><select className="fi" name="cabang_id" defaultValue={cabangId}>
          <option value="">Semua cabang yang dapat diakses</option>
          {cabangId && !cabangOptions.some(branch => branch.id === cabangId) && <option value={cabangId}>{siap ? "Cabang tidak ada pada data" : "Cabang terpilih"}</option>}
          {cabangOptions.map(branch => <option key={branch.id} value={branch.id}>{labelCabang.get(branch.id) ?? branch.name}</option>)}
        </select></div>
        <div><label className="flab">Jenis</label><select className="fi" name="jenis" defaultValue={jenis}>
          {kanal === "Klinik" ? <>
            <option value="Racikan">Racikan</option><option value="Obat">Obat lain</option>
            <option value={SEMUA_JENIS_KLINIK}>Semua baris invoice klinik</option>
            <option value="Jasa">Jasa/tindakan</option><option value="Biaya Admin">Biaya admin DEMO</option>
          </> : <option value="Barang">{kanal === "Grosir" ? "Barang faktur grosir" : "Barang kasir/online"}</option>}
        </select></div>
        <div><label className="flab">Kategori</label><select className="fi" name="kategori" defaultValue={kategori}>
          <option value="">Semua</option>
          {kategori && !kategoriOptions.includes(kategori) && <option value={kategori}>{kategori}</option>}
          {kategoriOptions.map(nama => <option key={nama} value={nama}>{nama}</option>)}
        </select></div>
        <div><label className="flab">Ringkasan</label><select className="fi" name="ringkasan" defaultValue={tampilRingkasan}>
          <option value="kategori">Per kategori</option><option value="item">Per item</option>
        </select></div>
        <div><label className="flab">Pelaksana tersimpan</label><select className="fi" name="pelaksana_id" defaultValue={pelaksanaId}>
          <option value="">Semua pelaksana</option>
          {pelaksanaId && !pelaksanaOptions.some(person => person.id === pelaksanaId) && <option value={pelaksanaId}>{siap ? "Pelaksana tidak ada pada data" : "Pelaksana terpilih"}</option>}
          {pelaksanaOptions.map(person => <option key={person.id} value={person.id}>{labelPelaksana.get(person.id) ?? person.nama}</option>)}
        </select></div>
        <div><label className="flab">Cari nama / invoice / pelanggan / pelaksana</label><input className="fi" name="q" defaultValue={q} placeholder="Mis. puyer" style={{ minWidth: 190 }} /></div>
        <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
      </>}
      ringkasan={!pesanError ? <KartuAngka items={[
        { label: "Baris penjualan", nilai: terpilih.length.toLocaleString("id-ID") },
        { label: "Jumlah terjual", nilai: qtyTotal.toLocaleString("id-ID", { maximumFractionDigits: 2 }) },
        { label: kanal === "POS" ? "Neto barang sebelum retur dan fee" : kanal === "Klinik" || kanal === "Grosir" ? "Neto baris sebelum pajak" : "Nilai setelah diskon item", nilai: rupiah(nilaiTotal), warna: "#15803d" },
      ]} /> : undefined}
    >
      {pesanError ? <div className="p2ban" style={{ color: "#b91c1c" }}>{pesanError}</div> : <>
        <div className="crm-sec" style={{ marginBottom: 0 }}>
          <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <span style={{ fontSize: 10.5, color: "var(--tm)", alignSelf: "center" }}>Pilihan kolom berlaku di layar; berkas unduh tetap lengkap untuk payroll.</span>
            <Link className="btn-def" href={`/laporan/penjualan-barang/unduh?${csvParams}`}>
              <i className="ti ti-download" /> Unduh CSV ({terpilih.length} baris)
            </Link>
            <Link className="btn-def" href={`/laporan/penjualan-barang/unduh?${csvParams}&format=accurate`}>
              <i className="ti ti-file-spreadsheet" /> Unduh Excel (format Accurate)
            </Link>
            <Link className="btn-def" href={`/laporan/penjualan-barang/unduh?${csvParams}&format=xlsx`}>Excel lengkap</Link>
            <a className="btn-def" href={`/laporan/penjualan-barang/unduh?${csvParams}&format=print`} target="_blank" rel="noopener noreferrer">Cetak / PDF lengkap</a>
          </div>
          {perItem ? <>
            <div style={{ fontWeight: 700, fontSize: 12, margin: "4px 0 6px" }}>Ringkasan per item</div>
            <div style={{ overflowX: "auto", marginBottom: 16 }}><table className="tbl" style={{ minWidth: 820, width: "100%" }}>
              <thead><tr><th>Barang / layanan</th><th>Kode</th><th>Kategori</th><th>Sub kategori</th><th>Jenis</th><th style={{ textAlign: "right" }}>Baris</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Total</th></tr></thead>
              <tbody>
                {perItem.items.map((item, index) => <tr key={`${index}-${item.nama}-${item.satuan}`}>
                  <td style={{ fontWeight: 600 }}>{item.nama}</td>
                  <td style={{ fontSize: 10.5 }}>{item.kode}</td>
                  <td style={{ fontSize: 10.5 }}>{item.kategori}</td>
                  <td style={{ fontSize: 10.5 }}>{item.subKategori}</td>
                  <td>{item.jenis}</td>
                  <td style={{ textAlign: "right" }}>{item.baris.toLocaleString("id-ID")}</td>
                  <td style={{ textAlign: "right" }}>{item.qty.toLocaleString("id-ID", { maximumFractionDigits: 2 })}{item.satuan ? ` ${item.satuan}` : ""}</td>
                  <td style={{ textAlign: "right", fontWeight: 700 }}>{rupiah(item.nilai)}</td>
                </tr>)}
                {perItem.items.length === 0 && <TabelKosong kolom={8} pesan="Belum ada penjualan untuk pilihan ini." />}
                <tr style={{ fontWeight: 800 }}><td colSpan={5}>Jumlah semua item</td>
                  <td style={{ textAlign: "right" }}>{perItem.totalBaris.toLocaleString("id-ID")}</td>
                  <td style={{ textAlign: "right" }}>{perItem.totalQty.toLocaleString("id-ID", { maximumFractionDigits: 2 })}</td>
                  <td style={{ textAlign: "right" }}>{rupiah(perItem.totalNilai)}</td></tr>
              </tbody>
            </table></div>
          </> : <>
          <div style={{ fontWeight: 700, fontSize: 12, margin: "4px 0 6px" }}>Ringkasan per kategori</div>
            <div style={{ overflowX: "auto", marginBottom: 16 }}><table className="tbl" style={{ minWidth: 520, width: "100%" }}>
              <thead><tr><th>Kategori</th><th>Sub kategori</th><th style={{ textAlign: "right" }}>Baris</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Total</th></tr></thead>
              <tbody>
                {barisTabelRingkasan(ringkasan).map(baris => <tr key={`${baris.tingkat}-${baris.kategori}-${baris.subKategori}`} style={baris.tingkat === "sub" ? { background: "var(--sf1)" } : undefined}>
                  <td style={{ fontWeight: baris.tingkat === "kategori" ? 700 : 400 }}>{baris.tingkat === "kategori" ? baris.kategori : ""}</td>
                  <td>{baris.tingkat === "sub" ? baris.subKategori : "—"}</td>
                  <td style={{ textAlign: "right" }}>{baris.baris.toLocaleString("id-ID")}</td>
                  <td style={{ textAlign: "right" }}>{baris.qty.toLocaleString("id-ID", { maximumFractionDigits: 2 })}</td>
                  <td style={{ textAlign: "right", fontWeight: baris.tingkat === "kategori" ? 700 : 400 }}>{rupiah(baris.nilai)}</td>
                </tr>)}
                {ringkasan.groups.length === 0 && <TabelKosong kolom={5} pesan="Belum ada penjualan untuk pilihan ini." />}
                <tr style={{ fontWeight: 800 }}><td colSpan={2}>Jumlah semua kategori</td>
                  <td style={{ textAlign: "right" }}>{ringkasan.totalBaris.toLocaleString("id-ID")}</td>
                  <td style={{ textAlign: "right" }}>{ringkasan.totalQty.toLocaleString("id-ID", { maximumFractionDigits: 2 })}</td>
                  <td style={{ textAlign: "right" }}>{rupiah(ringkasan.totalNilai)}</td></tr>
              </tbody>
            </table></div>
          </>}
          <div style={{ fontWeight: 700, fontSize: 12, margin: "4px 0 6px" }}>Rincian per baris</div>
          <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 1650, width: "100%" }}>
            <thead><tr>
              <th>Waktu</th><th>No. dokumen</th><th>Cabang</th><th>Pelanggan / pasien</th><th>Barang / layanan</th><th>Kode</th><th>Kategori</th><th>Sub kategori</th><th>Pelaksana tersimpan</th>
              <th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Harga</th>
              <th style={{ textAlign: "right" }}>{kanal === "Online" || kanal === "Grosir" ? "Diskon item" : "Potongan / pembulatan"}</th><th style={{ textAlign: "right" }}>Nilai baris</th>
            </tr></thead>
            <tbody>
              {terlihat.map((row) => <tr key={row.id} style={row.indukId ? { background: "var(--sf1)" } : undefined}>
                <td style={{ whiteSpace: "nowrap", fontSize: 10.5 }}>{row.indukId ? "" : waktuWIB(row.waktu)}</td>
                <td>{row.indukId ? "" : <Link href={row.href} style={{ color: "#2563eb", fontWeight: 700 }}>{row.dokumen}</Link>}</td>
                <td>{row.indukId ? "" : row.cabang}</td><td>{row.indukId ? "" : <>{row.pelanggan}{row.hewan !== "—" && <div style={{ color: "var(--td)" }}>Pasien: {row.hewan}</div>}</>}</td>
                {/* Baris anak = BMHP tindakan: hanya jumlah, satuan dan HPP-nya; nilai jualnya nol. */}
                <td style={{ fontWeight: row.indukId ? 400 : 600, paddingLeft: row.indukId ? 24 : undefined }}>{row.nama}
                  <div style={{ fontSize: 9.5, fontWeight: 400, color: "var(--td)" }}>
                    {row.indukId
                      ? `BMHP tindakan · HPP ${rupiah(row.hpp ?? 0)}`
                      : `${row.jenis}${row.status !== "—" ? ` · ${row.status}` : ""}${row.kanal === "Grosir" ? ` · HPP ${row.hpp == null ? "belum tercatat" : rupiah(row.hpp)}` : ""}`}
                  </div></td>
                <td style={{ fontSize: 10.5 }}>{row.indukId ? "" : row.kode}</td>
                <td style={{ fontSize: 10.5 }}>{row.indukId ? "" : row.kategori}</td>
                <td style={{ fontSize: 10.5 }}>{row.indukId ? "" : row.subKategori}</td>
                <td>{row.indukId ? "" : row.pelaksana}</td>
                <td style={{ textAlign: "right" }}>{row.qty.toLocaleString("id-ID", { maximumFractionDigits: 2 })}{row.satuan ? ` ${row.satuan}` : ""}</td>
                <td style={{ textAlign: "right" }}>{row.indukId ? "—" : rupiah(row.harga)}</td>
                <td style={{ textAlign: "right" }}>{row.diskon ? rupiah(row.diskon) : "—"}</td>
                <td style={{ textAlign: "right", fontWeight: 700 }}>{rupiah(row.nilai)}</td>
              </tr>)}
              {terlihat.length === 0 && <TabelKosong kolom={13} pesan="Belum ada penjualan untuk pilihan ini." />}
            </tbody>
          </table></div>
          <div style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", marginTop: 12, fontSize: 11 }}>
            <span>Halaman {halamanAktif} dari {banyakHalaman}</span>
            <div style={{ display: "flex", gap: 8 }}>
              {halamanAktif > 1 && <Link className="btn-def" href={tautanHalaman(halamanAktif - 1)}>Sebelumnya</Link>}
              {halamanAktif < banyakHalaman && <Link className="btn-def" href={tautanHalaman(halamanAktif + 1)}>Berikutnya</Link>}
            </div>
          </div>
          <div style={{ fontSize: 10, color: "var(--td)", marginTop: 12 }}>
            {kanal === "Grosir"
              ? "Nilai baris faktur grosir = qty × harga − diskon baris, yaitu dasar DPP sebelum PPN; jumlah seluruh barisnya sama dengan DPP fakturnya. Faktur dihitung pada tanggal fakturnya (jam ditampilkan 00.00 karena faktur hanya menyimpan tanggal) dan ikut sejak terbit walau belum dibayar. Faktur batal, faktur yang sudah diganti faktur koreksi, faktur saldo awal, dan faktur selisih stok opname tidak ikut. HPP grosir diakui di dokumen Pengiriman; baris tanpa pengiriman ditampilkan \"belum tercatat\"."
              : kanal === "POS"
              ? "Neto POS dibagi ke tiap barang dari total struk sebelum fee merchant, termasuk diskon nota, voucher, poin, dan pembulatan. Selisih pembulatan bisa bernilai negatif. Retur kasir belum dialokasikan ke baris; total setelah retur dapat berbeda."
              : kanal === "Klinik"
                ? "Neto invoice klinik dibagi ke tiap baris setelah diskon invoice, termasuk promo, voucher, poin, dan pembulatan; pajak dan pembayaran DP tidak masuk nilai baris. Selisih pembulatan bisa bernilai negatif."
                : "Nilai baris sudah memperhitungkan diskon per barang. Diskon tingkat nota, retur, dan pajak belum dibagi ke tiap baris; total bisa berbeda dari pembayaran."}
            {" "}BMHP tindakan klinik tampil sebagai baris anak dengan nilai nol; biayanya sudah masuk HPP baris tindakan, jadi omzet tidak dihitung dua kali.
            {" "}Racikan dicocokkan dengan resep pada kunjungan yang sama. Filter pelaksana memakai ID yang tersimpan pada baris jasa; baris dengan dokter dan pelaksana muncul pada filter masing-masing, tetapi omzet cabang menghitung baris itu sekali. Ini laporan penjualan, bukan total insentif.
          </div>
        </div>
      </>}
    </LaporanPage>
  );
}
