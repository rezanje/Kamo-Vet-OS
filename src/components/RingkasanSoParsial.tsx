import Link from "next/link";
import { angka } from "@/lib/opname-laporan";
import { AMBANG_MELEWATI_BATAS_SO_PARSIAL, jenisBannerSoParsial, melewatiAmbang, selisihBersihJual, type RingkasanSoParsial as Data } from "@/lib/so-parsial-closing";

/**
 * Banner SO PARSIAL di layar TUTUP SHIFT kasir (Andri 7 Des 2026): "berapa minus, balance, lebihnya".
 * Judul = SELISIH BERSIH nilai jual (kurang dikurangi lebih, satu cabang satu hari); di bawahnya kurang • lebih • neto, dan tiga kotak KURANG • LEBIH • NETO (pcs, barang, Rupiah).
 * Warna ditentukan SELISIH BERSIH (keputusan Andri 10 Des 2026, pilihan "neto"): MERAH pekat + MELEWATI BATAS hanya bila KURANG bersih >= Rp300.000;
 * AMBAR bila kurang bersih di bawah batas; abu-abu tenang bila lebih bersih / seimbang / tidak ada laporan / semua cocok. Lebih bersih TIDAK pernah merah.
 * INFORMASI saja: stok dan jurnal tidak berubah.
 * Rupiah = NILAI JUAL (harga jual x selisih; kurang / lebih / neto, satu cabang satu hari) untuk SEMUA peran termasuk kasir (keputusan Andri 7 Des 2026).
 * MODAL / HPP tidak pernah tampil di komponen ini.
 * Sengaja bukan <form>/<button submit>: Enter tidak bisa menutup banner atau mengirim penutupan shift; rincian memakai <details> bawaan browser.
 * Komponen sinkron (data dimuat halaman) supaya halaman tetap bisa dirender sinkron di tes.
 */
const rp = (n: number) => `${n < 0 ? "−" : ""}Rp${Math.abs(Math.round(n)).toLocaleString("id-ID")}`;
const rpTanda = (n: number) => `${Math.round(n) > 0 ? "+" : ""}${rp(n)}`; // neto: tanda + untuk lebih bersih (tanpa tanda terbaca seperti kurang)
const pcs = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${angka(Math.abs(n))} pcs`;
const MERAH = "#b91c1c";
const sel = { padding: "3px 4px", borderBottom: "1px solid #e5e7eb", verticalAlign: "top" } as const;

type Gaya = { latar: string; teks: string; garis: string; kotak: string };
const GAYA: Record<"merah" | "ambar" | "abu", Gaya> = {
  merah: { latar: MERAH, teks: "#fff", garis: "3px solid #7f1d1d", kotak: "rgba(255,255,255,.18)" },
  ambar: { latar: "#fef3c7", teks: "#78350f", garis: "3px solid #d97706", kotak: "rgba(255,255,255,.75)" },
  abu: { latar: "#f3f4f6", teks: "#374151", garis: "1px solid #d1d5db", kotak: "#fff" },
};

export function RingkasanSoParsial({ data, hariIni, tanggalLabel, linkDaftar }: {
  data: Data | "gagal" | null; hariIni: boolean; tanggalLabel?: string; linkDaftar?: string | null;
}) {
  if (data === null) return null;
  const kapan = hariIni ? "hari ini" : (tanggalLabel ?? "tanggal ini");
  const abu = { margin: "0 0 12px", padding: "6px 10px", borderRadius: 8, background: "#f3f4f6", border: "1px solid #e5e7eb", color: "#4b5563", fontSize: 12 } as const;
  if (data === "gagal") {
    return <div data-so-parsial-abu style={abu}>Ringkasan SO parsial belum dapat dimuat. Penutupan shift tidak terpengaruh.</div>;
  }
  if (data.totalLaporan === 0) {
    return <div data-so-parsial-abu style={abu}>{hariIni ? "Tidak ada SO parsial hari ini" : `Tidak ada SO parsial pada ${kapan}`}</div>;
  }
  const t = data.total;
  const neto = t.qtyPlus - t.qtyMinus;
  const n = data.nilai;
  const bersih = selisihBersihJual(data); // negatif = kurang bersih
  const jenis = jenisBannerSoParsial(data);
  const g = GAYA[jenis];
  const lewat = melewatiAmbang(data); // batas atas KURANG BERSIH nilai jual (kurang dikurangi lebih)
  const adaSelisih = t.jumlahMinus + t.jumlahPlus > 0 || bersih !== 0;
  const judul = hariIni ? "HARI INI" : (tanggalLabel ?? "tanggal ini").toUpperCase();
  // Dua potongan tak terputus supaya patah baris jatuh di antaranya (bukan di tengah "KURANG Rp5 / 000").
  const [kepala, isi] = adaSelisih
    ? [`SO PARSIAL ${judul}:`, bersih < 0 ? `Selisih bersih KURANG ${rp(-bersih)}` : bersih > 0 ? `Selisih bersih LEBIH ${rp(bersih)}` : "Selisih bersih Rp0 (seimbang)"]
    : [`SO parsial ${kapan}:`, `${data.totalLaporan} laporan, tidak ada selisih`];
  const tanpaPatah = { whiteSpace: "nowrap", display: "inline-block" } as const;

  const kotak = (kode: string, label: string, besar: string, kecil: string, rupiahTeks: string | null) => (
    <div data-so-parsial-angka={kode} style={{ flex: "1 1 0", minWidth: 0, background: g.kotak, borderRadius: 8, padding: "6px 8px", textAlign: "center" }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".04em" }}>{label}</div>
      <div data-so-parsial-besar style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.15 }}>{besar}</div>
      <div style={{ fontSize: 10.5 }}>{kecil}</div>
      {rupiahTeks && <div data-so-parsial-rp style={{ fontSize: 11.5, fontWeight: 700 }}>{rupiahTeks}</div>}
    </div>
  );
  const barisAngka = (
    <div data-so-parsial-tiga style={{ display: "flex", gap: 6, marginTop: 8 }}>
      {kotak("kurang", "KURANG", `${angka(t.qtyMinus)} pcs`, `${t.jumlahMinus} barang`, rp(Math.abs(n.jual_minus)))}
      {kotak("lebih", "LEBIH", `${angka(t.qtyPlus)} pcs`, `${t.jumlahPlus} barang`, rp(n.jual_plus))}
      {kotak("neto", "NETO", neto === 0 ? "0 (seimbang)" : pcs(neto), `${t.jumlahMinus + t.jumlahPlus} barang selisih`, rpTanda(n.jual_neto))}
    </div>
  );

  const rincian = (
    <details data-so-parsial-rincian style={{ marginTop: 8, fontSize: 12 }}>
      <summary style={{ cursor: "pointer", fontWeight: 700 }}>Lihat rincian ({data.totalLaporan} laporan)</summary>
      <div style={{ marginTop: 6, lineHeight: 1.5, background: "#fff", color: "#1f2937", borderRadius: 8, padding: "8px 10px" }}>
        <div>{data.totalLaporan} laporan · barang dihitung {t.jumlahDihitung}/{t.jumlahBarang} · perlu dicek {t.jumlahBendera} barang</div>
        <div data-so-parsial-satuan style={{ fontSize: 10.5, opacity: 0.85 }}>pcs = jumlah mentah semua satuan (KG, BOX, dan lainnya dijumlah apa adanya)</div>
        <div data-so-parsial-nilaijual style={{ marginTop: 4 }}>
          <b>NILAI JUAL</b> (harga jual saat laporan disimpan, bukan pembukuan): kurang {rp(Math.abs(n.jual_minus))} · lebih {rp(n.jual_plus)} · neto {rpTanda(n.jual_neto)}
        </div>
        {lewat && (
          <div data-so-parsial-kalimat-batas style={{ marginTop: 4 }}>Selisih bersih kurang SO parsial melewati batas Rp{AMBANG_MELEWATI_BATAS_SO_PARSIAL.toLocaleString("id-ID")} (tidak memengaruhi stok/jurnal)</div>
        )}
        {bersih >= AMBANG_MELEWATI_BATAS_SO_PARSIAL && (
          <div data-so-parsial-catatan-lebih style={{ marginTop: 4 }}>Catatan: selisih lebih bersih {rp(bersih)} (netral, tidak memengaruhi stok/jurnal)</div>
        )}
        <div style={{ overflowX: "auto", marginTop: 6 }}>
          <table style={{ width: "100%", fontSize: 10.5, borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ ...sel, textAlign: "left" }}>No bukti · gudang</th><th style={{ ...sel, textAlign: "right" }}>Hitung</th><th style={{ ...sel, textAlign: "right" }}>Kurang</th><th style={{ ...sel, textAlign: "right" }}>Lebih</th><th style={{ ...sel, textAlign: "right" }}>Cek</th>
              </tr>
            </thead>
            <tbody>
              {data.baris.map((b) => (
                <tr key={b.laporan_id}>
                  <td style={sel}><b>{b.no_bukti}</b>{b.revisi_terakhir > 1 ? ` · rev ${b.revisi_terakhir}` : ""}<br />{b.gudang ?? "—"}</td>
                  <td style={{ ...sel, textAlign: "right" }}>{b.ringkasan.jumlah_dihitung}/{b.ringkasan.jumlah_barang}</td>
                  <td style={{ ...sel, textAlign: "right" }}>{b.ringkasan.jumlah_minus} · {angka(b.ringkasan.qty_minus)}</td>
                  <td style={{ ...sel, textAlign: "right" }}>{b.ringkasan.jumlah_plus} · {angka(b.ringkasan.qty_plus)}</td>
                  <td style={{ ...sel, textAlign: "right" }}>{b.ringkasan.jumlah_bendera}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.baris.some((b) => b.barang.length > 0) && (
          <ul data-so-parsial-barang style={{ margin: "6px 0 0", paddingLeft: 16 }}>
            {data.baris.flatMap((b) => {
              const semua = b.ringkasan.jumlah_minus + b.ringkasan.jumlah_plus; // barang berselisih di laporan itu (daftar dari database dibatasi 20 per laporan)
              return [
                ...b.barang.map((x) => (
                  <li key={`${b.laporan_id}:${x.kode}`}>{b.no_bukti} · {x.nama} · {x.selisih < 0 ? "kurang" : "lebih"} {angka(Math.abs(x.selisih))} {x.satuan ?? "pcs"}</li>
                )),
                ...(b.barang.length < semua ? [<li key={`${b.laporan_id}:potong`} data-so-parsial-potong>{b.no_bukti} · Menampilkan {b.barang.length} dari {semua} barang</li>] : []),
              ];
            })}
          </ul>
        )}
        {data.totalLaporan > data.baris.length && <div style={{ marginTop: 4 }}>Menampilkan {data.baris.length} dari {data.totalLaporan} laporan.</div>}
        {linkDaftar && <div style={{ marginTop: 4 }}><Link href={linkDaftar} style={{ color: "inherit", textDecoration: "underline" }}>Buka daftar laporan SO</Link></div>}
      </div>
    </details>
  );

  return (
    <div {...{ [`data-so-parsial-${jenis}`]: "" }} role="status" style={{ margin: "0 0 12px", padding: adaSelisih ? "12px 14px" : "8px 12px", borderRadius: 10, background: g.latar, color: g.teks, border: g.garis, ...(jenis === "merah" ? { boxShadow: "0 2px 8px rgba(127,29,29,.35)" } : {}) }}>
      <div data-so-parsial-utama style={{ fontSize: adaSelisih ? 17 : 13, fontWeight: 800, lineHeight: 1.2 }}><span style={tanpaPatah}>{kepala}</span>{" "}<span style={tanpaPatah}>{isi}</span></div>
      {adaSelisih && (
        <div data-so-parsial-nilai style={{ fontSize: 14, fontWeight: 700, marginTop: 3 }}>
          {/* tiga potongan tak terputus: di layar sempit patah baris jatuh di antaranya, bukan di tengah angka */}
          <span style={tanpaPatah}>kurang {rp(Math.abs(n.jual_minus))}</span>{" · "}<span style={tanpaPatah}>lebih {rp(n.jual_plus)}</span>{" · "}<span style={tanpaPatah}>neto {rpTanda(n.jual_neto)}</span>
          {lewat && <>{" · "}<strong data-so-parsial-batas style={{ ...tanpaPatah, fontWeight: 900, textDecoration: "underline" }}>MELEWATI BATAS</strong></>}
        </div>
      )}
      {barisAngka}
      <div style={{ fontSize: 10.5, marginTop: 5, opacity: 0.95 }}>Rp = nilai jual · Stok & jurnal tidak berubah</div>
      {rincian}
    </div>
  );
}
