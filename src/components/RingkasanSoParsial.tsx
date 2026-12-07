import Link from "next/link";
import { angka } from "@/lib/opname-laporan";
import { AMBANG_MELEWATI_BATAS_SO_PARSIAL, melewatiAmbang, type RingkasanSoParsial as Data } from "@/lib/so-parsial-closing";

/**
 * Banner SO PARSIAL di layar TUTUP SHIFT kasir (Andri 7 Des 2026): "berapa minus, balance, lebihnya".
 * Tiga angka besar KURANG • LEBIH • NETO (pcs dan jumlah barang). MERAH pekat bila ada selisih kurang (berapa pun nilainya),
 * AMBAR bila hanya ada lebih, abu-abu tenang bila tidak ada laporan / semua cocok. INFORMASI saja: stok dan jurnal tidak berubah.
 * Rupiah total PERKIRAAN (modal kurang / lebih / neto, satu cabang satu hari) tampil ke kasir juga (keputusan Andri 7 Des 2026), hanya bila `tampilkanRupiah` DAN database mengirimnya.
 * Sengaja bukan <form>/<button submit>: Enter tidak bisa menutup banner atau mengirim penutupan shift; rincian memakai <details> bawaan browser.
 * Komponen sinkron (data dimuat halaman) supaya halaman tetap bisa dirender sinkron di tes.
 */
const rp = (n: number) => `${n < 0 ? "−" : ""}Rp${Math.abs(Math.round(n)).toLocaleString("id-ID")}`;
const pcs = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${angka(Math.abs(n))} pcs`;
const MERAH = "#b91c1c";
const sel = { padding: "3px 4px", borderBottom: "1px solid #e5e7eb", verticalAlign: "top" } as const;

type Gaya = { latar: string; teks: string; garis: string; kotak: string };
const GAYA: Record<"merah" | "ambar" | "abu", Gaya> = {
  merah: { latar: MERAH, teks: "#fff", garis: "3px solid #7f1d1d", kotak: "rgba(255,255,255,.18)" },
  ambar: { latar: "#fef3c7", teks: "#78350f", garis: "3px solid #d97706", kotak: "rgba(255,255,255,.75)" },
  abu: { latar: "#f3f4f6", teks: "#374151", garis: "1px solid #d1d5db", kotak: "#fff" },
};

export function RingkasanSoParsial({ data, hariIni, tanggalLabel, linkDaftar, tampilkanRupiah = true }: {
  data: Data | "gagal" | null; hariIni: boolean; tanggalLabel?: string; linkDaftar?: string | null;
  /** Saklar tampilan Rupiah total (TAMPILKAN_RUPIAH_SO_PARSIAL_KASIR di layar kasir). Database tetap menentukan siapa menerima nilai; tidak pernah ada nilai per barang. */
  tampilkanRupiah?: boolean;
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
  const jenis: "merah" | "ambar" | "abu" = t.jumlahMinus > 0 ? "merah" : t.jumlahPlus > 0 ? "ambar" : "abu";
  const g = GAYA[jenis];
  const n = tampilkanRupiah ? data.nilai : null;
  const lewat = n !== null && melewatiAmbang(data); // batas = angka Rupiah: ikut saklar Rupiah
  const judul = hariIni ? "HARI INI" : (tanggalLabel ?? "tanggal ini").toUpperCase();
  // Dua potongan tak terputus supaya patah baris jatuh di antaranya (bukan di tengah "KURANG 5 / pcs").
  const [kepala, isi] = jenis === "merah" ? [`SO PARSIAL ${judul}:`, `KURANG ${angka(t.qtyMinus)} pcs • ${t.jumlahMinus} barang`]
    : jenis === "ambar" ? [`SO PARSIAL ${judul}:`, `LEBIH ${angka(t.qtyPlus)} pcs • ${t.jumlahPlus} barang`]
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
      {kotak("kurang", "KURANG", `${angka(t.qtyMinus)} pcs`, `${t.jumlahMinus} barang`, n ? rp(Math.abs(n.hpp_minus)) : null)}
      {kotak("lebih", "LEBIH", `${angka(t.qtyPlus)} pcs`, `${t.jumlahPlus} barang`, n ? rp(n.hpp_plus) : null)}
      {kotak("neto", "NETO", neto === 0 ? "0 (seimbang)" : pcs(neto), `${t.jumlahMinus + t.jumlahPlus} barang selisih`, n ? rp(n.hpp_neto) : null)}
    </div>
  );

  const rincian = (
    <details data-so-parsial-rincian style={{ marginTop: 8, fontSize: 12 }}>
      <summary style={{ cursor: "pointer", fontWeight: 700 }}>Lihat rincian ({data.totalLaporan} laporan)</summary>
      <div style={{ marginTop: 6, lineHeight: 1.5, background: "#fff", color: "#1f2937", borderRadius: 8, padding: "8px 10px" }}>
        <div>{data.totalLaporan} laporan · barang dihitung {t.jumlahDihitung}/{t.jumlahBarang} · perlu dicek {t.jumlahBendera} barang</div>
        {n && (
          <div data-so-parsial-perkiraan style={{ marginTop: 4 }}>
            <b>PERKIRAAN</b> (bukan pembukuan): modal kurang {rp(Math.abs(n.hpp_minus))} · modal lebih {rp(n.hpp_plus)} · modal neto {rp(n.hpp_neto)} · nilai jual neto {rp(n.jual_neto)}
            {n.jumlah_hpp_kosong > 0 ? ` · ${n.jumlah_hpp_kosong} barang modalnya belum diketahui` : ""}
          </div>
        )}
        {lewat && (
          <div style={{ marginTop: 4 }}>Informasi: selisih kurang SO parsial melewati batas Rp{AMBANG_MELEWATI_BATAS_SO_PARSIAL.toLocaleString("id-ID")} (tidak memengaruhi stok/jurnal)</div>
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
            {data.baris.flatMap((b) => b.barang.map((x) => (
              <li key={`${b.laporan_id}:${x.kode}`}>{b.no_bukti} · {x.nama} · {x.selisih < 0 ? "kurang" : "lebih"} {angka(Math.abs(x.selisih))} {x.satuan ?? "pcs"}</li>
            )))}
          </ul>
        )}
        {data.totalLaporan > data.baris.length && <div style={{ marginTop: 4 }}>Menampilkan {data.baris.length} dari {data.totalLaporan} laporan.</div>}
        {linkDaftar && <div style={{ marginTop: 4 }}><Link href={linkDaftar} style={{ color: "inherit", textDecoration: "underline" }}>Buka daftar laporan SO</Link></div>}
      </div>
    </details>
  );

  return (
    <div {...{ [`data-so-parsial-${jenis}`]: "" }} role="status" style={{ margin: "0 0 12px", padding: jenis === "abu" ? "8px 12px" : "12px 14px", borderRadius: 10, background: g.latar, color: g.teks, border: g.garis, ...(jenis === "merah" ? { boxShadow: "0 2px 8px rgba(127,29,29,.35)" } : {}) }}>
      <div data-so-parsial-utama style={{ fontSize: jenis === "abu" ? 13 : 17, fontWeight: 800, lineHeight: 1.2 }}><span style={tanpaPatah}>{kepala}</span>{" "}<span style={tanpaPatah}>{isi}</span></div>
      {n && jenis !== "abu" && (
        <div data-so-parsial-nilai style={{ fontSize: 14, fontWeight: 700, marginTop: 3 }}>
          <span style={tanpaPatah}>perkiraan modal {jenis === "merah" ? `kurang ${rp(Math.abs(n.hpp_minus))}` : `lebih ${rp(n.hpp_plus)}`}</span>
          {lewat && <>{" · "}<strong data-so-parsial-batas style={{ ...tanpaPatah, fontWeight: 900, textDecoration: "underline" }}>MELEWATI BATAS</strong></>}
        </div>
      )}
      {barisAngka}
      <div style={{ fontSize: 10.5, marginTop: 5, opacity: 0.95 }}>Stok & jurnal tidak berubah</div>
      {rincian}
    </div>
  );
}
