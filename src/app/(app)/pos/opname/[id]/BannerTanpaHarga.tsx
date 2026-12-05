import { JUDUL_BANNER_KURANG, qtyBanner, type TanpaHargaSO } from "@/lib/opname-tanpa-harga";

/**
 * SO-KURANG-TANPA-HPP: banner AMBER tetap di layar hasil SO (kasir dan kantor) selama hasilnya ada. Sumber: kuitansi posting (read_opname_tanpa_harga), bukan hitungan ulang,
 * jadi isinya sama persis dengan yang dicatat saat posting. Hanya nama, jumlah, gudang; tanpa nilai uang (layar kasir tidak memuat modal).
 */
export function BannerTanpaHarga({ data }: { data: TanpaHargaSO | null }) {
  if (!data || data.kurang.length === 0) return null;
  return (
    <div className="p2ban" role="status" data-banner-tanpa-harga style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
      <i className="ti ti-alert-triangle" /> <b>{JUDUL_BANNER_KURANG}</b>: {data.kurang.length} barang diposting dengan HPP 0. Stok tetap berkurang dan nilai barang ini dicatat Rp 0 (tanpa jurnal). Isi harga beli barang ini, lalu minta Finance memeriksa nilainya.
      <ul style={{ margin: "4px 0 2px 18px", padding: 0 }}>
        {data.kurang.map((b, i) => <li key={`${b.item_id}-${i}`} data-tanpa-harga-baris>{b.name} · kurang {qtyBanner(b.qty)} {b.unit} · gudang {b.gudang}</li>)}
      </ul>
    </div>
  );
}
