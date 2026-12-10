import { KartuTotalJual } from "@/components/KartuTotalJual";
import { DEFINISI_IMPOR, type KategoriImpor, type RingkasanImpor as Ringkasan, type TotalImpor } from "@/lib/online-ringkasan-impor";
import { qtyTampil } from "@/lib/online-ringkasan";

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const angka = (n: number) => Math.round(n).toLocaleString("id-ID");

const SISA: { kunci: KategoriImpor; label: string }[] = [
  { kunci: "perluPeriksa", label: "Perlu diperiksa (barang belum cocok / ada blok)" },
  { kunci: "sudahAda", label: "Sudah diimpor sebelumnya (tidak dobel)" },
  { kunci: "dilewati", label: "Dilewati (dibatalkan, belum bayar, data tidak valid)" },
  { kunci: "gagal", label: "Gagal disimpan" },
  { kunci: "siap", label: "Siap tetapi belum tersimpan" },
];

// Ringkasan layar impor: isi FILE vs yang AKAN/SUDAH disimpan, selisih disorot, dan rincian pesanan yang tidak masuk (qty + nilai).
export function RingkasanImpor({ r }: { r: Ringkasan }) {
  const setelah = r.tahap === "setelah-simpan";
  const labelDisimpan = setelah ? "Sudah tersimpan" : "Akan disimpan";
  const beda = (f: number, d: number) => Math.round((f - d) * 1000) !== 0;
  const kartu = (t: TotalImpor, banding?: TotalImpor) => [
    { label: "Jumlah pesanan", nilai: angka(t.pesanan), sorot: banding ? beda(banding.pesanan, t.pesanan) : false },
    { label: "Produk berbeda", nilai: angka(t.produk) },
    { label: "Total qty", nilai: qtyTampil(t.qty), sorot: banding ? beda(banding.qty, t.qty) : false },
    { label: "Total harga", nilai: rp(t.total), sorot: banding ? beda(banding.total, t.total) : false },
  ];
  // Pratinjau: "siap" adalah yang AKAN disimpan, bukan sisa.
  const sisa = SISA.filter((s) => r.kategori[s.kunci].pesanan > 0 && !(s.kunci === "siap" && !setelah));
  return (
    <section aria-label="Ringkasan impor Shopee" data-ringkasan-impor data-tahap={r.tahap} className="crm-sec" style={{ marginBottom: 0 }}>
      <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
        Ringkasan untuk dicocokkan dengan laporan Shopee <span style={{ fontWeight: 400, color: "var(--tm)" }}>— {setelah ? "setelah simpan" : "pratinjau, belum disimpan"}</span>
      </div>
      <div style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 3 }}>Isi file Shopee (semua pesanan di file)</div>
      <div data-grup="file"><KartuTotalJual label="Isi file Shopee" kartu={kartu(r.file)} /></div>
      <div style={{ fontSize: 10, color: "var(--td)", marginTop: 3 }}>
        Total harga = Σ qty × Harga Setelah Diskon. Total Pembayaran Shopee di file (sudah termasuk ongkir/voucher): <b data-bayar-shopee>{rp(r.file.bayarShopee)}</b>
        {r.file.tanpaTotalPembayaran > 0 && <> · {angka(r.file.tanpaTotalPembayaran)} pesanan tanpa kolom Total Pembayaran</>}
        {r.file.barisTakValid > 0 && <> · <b style={{ color: "#b45309" }}>{angka(r.file.barisTakValid)} baris jumlah/harga tidak terbaca (dihitung 0)</b></>}
      </div>
      <div style={{ fontSize: 10.5, color: "var(--tm)", margin: "8px 0 3px" }}>{labelDisimpan} (yang dicatat ke Penjualan Online)</div>
      <div data-grup="disimpan"><KartuTotalJual label={labelDisimpan} kartu={kartu(r.disimpan, r.file)} /></div>
      <div data-selisih role="status" style={{ marginTop: 8, padding: "7px 10px", borderRadius: 6, fontSize: 11.5, fontWeight: 600, background: r.cocok ? "#e8f5ee" : "#fef2f2", border: `.5px solid ${r.cocok ? "#86efac" : "#fca5a5"}`, color: r.cocok ? "#15803d" : "#b91c1c" }}>
        {r.cocok
          ? <>Cocok: seluruh isi file {setelah ? "sudah tersimpan" : "akan disimpan"}.</>
          : <>Selisih isi file − {labelDisimpan.toLowerCase()}: {angka(r.selisih.pesanan)} pesanan · qty {qtyTampil(r.selisih.qty)} · {rp(r.selisih.total)}. Rinciannya di bawah.</>}
      </div>
      {sisa.length > 0 && (
        <div style={{ overflowX: "auto", marginTop: 6 }}>
          <table className="tbl" style={{ minWidth: 560 }}>
            <thead><tr><th>Tidak ikut disimpan</th><th style={{ textAlign: "right" }}>Pesanan</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Total harga</th></tr></thead>
            <tbody>
              {sisa.map((s) => {
                const t = r.kategori[s.kunci];
                return (
                  <tr key={s.kunci} data-sisa={s.kunci}>
                    <td style={{ fontSize: 11.5 }}>{s.label}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5 }}>{angka(t.pesanan)}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5 }}>{qtyTampil(t.qty)}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 600 }}>{rp(t.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <details style={{ marginTop: 6 }}>
        <summary style={{ cursor: "pointer", fontSize: 10.5, color: "var(--tm)" }}>Arti angka</summary>
        <ul style={{ fontSize: 10.5, color: "var(--tm)", margin: "4px 0 0 16px", padding: 0 }}>
          {DEFINISI_IMPOR.map((d) => <li key={d}>{d}</li>)}
        </ul>
      </details>
    </section>
  );
}
