import Link from "next/link";
import { Suspense } from "react";
import { denganTampil } from "@/lib/report-gate";
import { muatPeringatanTransit, type PeringatanTransit as Data } from "@/lib/stok-transit-server";
import { HALAMAN_TRANSIT } from "@/lib/stok-transit";
import { createClient } from "@/lib/supabase/server";

/** Tampilan banner (murni, mudah dites). */
export function BannerTransit({ data }: { data: Data }) {
  return (
    <div className="p2ban" data-peringatan-transit role="status" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <i className="ti ti-truck-delivery" />
      <span>
        <strong>{data.lebih1.toLocaleString("id-ID")} kiriman transit lebih dari 1 hari</strong>
        {data.lebih3 > 0 && <>, {data.lebih3.toLocaleString("id-ID")} di antaranya lebih dari 3 hari</>}
        {" "}— barang sudah keluar dari gudang asal tetapi belum diterima.
      </span>
      <Link href={denganTampil(HALAMAN_TRANSIT)} style={{ fontWeight: 700, color: "#92400e" }}>Lihat laporan Stok Transit</Link>
    </div>
  );
}

/** Isi banner; diekspor supaya bisa dites tanpa Suspense. */
export async function PeringatanTransitIsi() {
  const data = await muatPeringatanTransit(await createClient());
  return data ? <BannerTransit data={data} /> : null;
}

/**
 * Banner di daftar Pemindahan/Permintaan. Dibaca setelah daftar tampil (Suspense) dan senyap bila akun tidak berhak,
 * tidak ada kiriman lama, atau pembacaan gagal. Hanya untuk peran yang boleh membuka laporannya.
 */
export function PeringatanTransit() {
  return <Suspense fallback={null}><PeringatanTransitIsi /></Suspense>;
}
