import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import type { CSSProperties } from "react";

// Tiga tab di dalam satu menu CRM "Grooming Loyalti" (pola yang sama dengan tab Promo / Kode Voucher).
// Tab Pengaturan hanya ditampilkan bila akun memang boleh membukanya (Owner, Admin, Admin Umum); tab Laporan tidak pernah disembunyikan
// karena yang membuka halaman ini sudah lolos hak laporan atau pengaturan (database tetap memutuskan isinya).
const tabAktif = (aktif: boolean): CSSProperties => (aktif ? { background: "#eff6ff", color: "#2563eb", borderColor: "#bfdbfe", fontWeight: 700 } : {});

export function GroomingLoyaltiTab({ aktif, bolehPengaturan }: { aktif: "pengaturan" | "laporan" | "segmen"; bolehPengaturan: boolean }) {
  return (
    <div role="tablist" aria-label="Grooming Loyalti" style={{ display: "flex", gap: 6 }}>
      {bolehPengaturan && (
        <Link href="/crm/grooming-loyalti" role="tab" aria-selected={aktif === "pengaturan"} className="back-btn" style={tabAktif(aktif === "pengaturan")}>
          <i className="ti ti-settings" /> Pengaturan
        </Link>
      )}
      {/* Laporan = daftar berfilter (tanggal): BackLink membuka lagi filter terakhir di tab ini (aturan back-link-coverage). */}
      <BackLink href="/crm/grooming-loyalti/laporan" role="tab" aria-selected={aktif === "laporan"} className="back-btn" style={tabAktif(aktif === "laporan")}>
        <i className="ti ti-chart-bar" /> Laporan
      </BackLink>
      {/* Segmen = daftar berfilter (segmen, cabang, cari, halaman): BackLink juga, supaya kembali ke tab ini membuka filter terakhir. Hak buka = hak laporan (lihat lib/rute-pindah.ts). */}
      <BackLink href="/crm/grooming-loyalti/segmen" role="tab" aria-selected={aktif === "segmen"} className="back-btn" style={tabAktif(aktif === "segmen")}>
        <i className="ti ti-users-group" /> Segmen
      </BackLink>
    </div>
  );
}
