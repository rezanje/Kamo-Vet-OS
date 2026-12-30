import { infoVoucherLoyalti } from "@/lib/info-voucher-loyalti";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

/** Keterangan voucher grooming gratis di kolom pembayaran (klinik, kasir petshop, POS), gayanya sama dengan rincian promo. */
export function InfoVoucherLoyalti(props: Parameters<typeof infoVoucherLoyalti>[0]) {
  const info = infoVoucherLoyalti(props);
  if (info.status !== "memotong") {
    return (
      <div data-testid="catatan-kode-loyalti" style={{ fontSize: 10, color: info.status === "tanpa_baris" ? "#b91c1c" : "#166534", textAlign: "right" }}>{info.catatan}</div>
    );
  }
  return (
    <div data-testid="info-voucher-loyalti" style={{ fontSize: 10.5, color: "#15803d", margin: "2px 0 4px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: 600 }}>
        <span><i className="ti ti-discount-2" /> {info.judul}</span>
        <span style={{ whiteSpace: "nowrap" }}>- {rp(info.potongan)}</span>
      </div>
      <div style={{ fontSize: 10 }}>{info.catatan}</div>
    </div>
  );
}
