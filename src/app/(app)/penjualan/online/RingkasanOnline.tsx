import { KartuTotalJual } from "@/components/KartuTotalJual";
import { DEFINISI_TOTAL, kueriSaringan, labelSaringan, qtyTampil, type RingkasanJual, type SaringanOnline } from "@/lib/online-ringkasan";

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const angka = (n: number) => Math.round(n).toLocaleString("id-ID");

// Ringkasan seluruh hasil saringan (bukan hanya baris yang tampil): jumlah order, produk berbeda, total qty, total harga,
// plus rincian per produk (dilipat) dan unduhan CSV/Excel untuk dicocokkan dengan Laporan Penghasilan marketplace per SKU.
export function RingkasanOnline({ hasil, dibatalkan, saringan, tampil, galat }: {
  hasil: RingkasanJual | null; dibatalkan: number; saringan: SaringanOnline; tampil: number; galat?: string | null;
}) {
  const kueri = kueriSaringan(saringan);
  const unduh = (format: "csv" | "xlsx") => `/penjualan/online/unduh?format=${format}${kueri ? `&${kueri}` : ""}`;
  return (
    <section aria-label="Ringkasan penjualan online" data-ringkasan-online style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 6 }}>
        Saringan aktif: <b data-saringan-aktif>{labelSaringan(saringan)}</b>
      </div>
      {galat || !hasil ? (
        <div role="alert" className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
          <i className="ti ti-alert-triangle" /> {galat ?? "Ringkasan belum dapat dimuat."} Daftar di bawah tetap bisa dipakai.
        </div>
      ) : (
        <>
          <KartuTotalJual label="Total penjualan online sesuai saringan" kartu={[
            { label: "Jumlah order", nilai: angka(hasil.pesanan), catatan: hasil.pesanan > tampil ? `tabel menampilkan ${angka(tampil)} terbaru` : undefined },
            { label: "Produk berbeda", nilai: angka(hasil.produk) },
            { label: "Total qty", nilai: qtyTampil(hasil.qty), catatan: "satuan jual per baris" },
            { label: "Total harga", nilai: rp(hasil.total), catatan: "setelah diskon, sebelum komisi" },
          ]} />
          <div style={{ fontSize: 10.5, color: "var(--tm)", marginTop: 6 }} data-dibatalkan={dibatalkan}>
            Order dibatalkan (void) tidak ikut dihitung: <b>{angka(dibatalkan)}</b> order.
          </div>
          {hasil.selisihBaris !== 0 && (
            <div role="alert" className="p2ban" style={{ marginTop: 6, background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
              Total harga berbeda {rp(Math.abs(hasil.selisihBaris))} dari jumlah rincian barisnya ({hasil.selisihBaris > 0 ? "total order lebih besar" : "total order lebih kecil"}). Ada order yang total-nya tidak sama dengan isi barisnya — periksa sebelum dicocokkan.
            </div>
          )}
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: 11.5, fontWeight: 600 }}>Rincian per produk ({angka(hasil.produk)} produk)</summary>
            <div style={{ display: "flex", gap: 6, margin: "6px 0" }}>
              <a href={unduh("csv")} className="btn-def" style={{ textDecoration: "none" }}><i className="ti ti-file-type-csv" /> Unduh CSV</a>
              <a href={unduh("xlsx")} className="btn-def" style={{ textDecoration: "none" }}><i className="ti ti-file-spreadsheet" /> Unduh Excel</a>
            </div>
            <div style={{ overflow: "auto", maxHeight: 360 }}>
              <table className="tbl" style={{ minWidth: 640 }}>
                <thead><tr>
                  <th>Kode / SKU</th><th>Produk</th><th>Satuan</th>
                  <th style={{ textAlign: "right" }}>Order</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Total harga</th>
                </tr></thead>
                <tbody>
                  {hasil.produkRinci.map((p) => (
                    <tr key={p.kunci} data-produk={p.kunci}>
                      <td style={{ fontSize: 11 }}>{p.kode || "—"}</td>
                      <td style={{ fontSize: 11.5 }}>{p.nama}</td>
                      <td style={{ fontSize: 11 }}>{p.satuan || "—"}</td>
                      <td style={{ textAlign: "right", fontSize: 11 }}>{angka(p.pesanan)}</td>
                      <td style={{ textAlign: "right", fontSize: 11.5 }}>{qtyTampil(p.qty)}</td>
                      <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 600 }}>{rp(p.total)}</td>
                    </tr>
                  ))}
                  {hasil.produkRinci.length === 0 && (
                    <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}>Tidak ada produk pada saringan ini.</td></tr>
                  )}
                </tbody>
                {hasil.produkRinci.length > 0 && (
                  <tfoot><tr style={{ fontWeight: 700 }}>
                    <td colSpan={4} style={{ fontSize: 11 }}>Jumlah</td>
                    <td style={{ textAlign: "right", fontSize: 11.5 }}>{qtyTampil(hasil.qty)}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5 }}>{rp(hasil.produkRinci.reduce((a, p) => a + p.total, 0))}</td>
                  </tr></tfoot>
                )}
              </table>
            </div>
          </details>
        </>
      )}
      <details style={{ marginTop: 6 }}>
        <summary style={{ cursor: "pointer", fontSize: 10.5, color: "var(--tm)" }}>Arti angka</summary>
        <ul style={{ fontSize: 10.5, color: "var(--tm)", margin: "4px 0 0 16px", padding: 0 }}>
          {DEFINISI_TOTAL.map((d) => <li key={d}>{d}</li>)}
        </ul>
      </details>
    </section>
  );
}
