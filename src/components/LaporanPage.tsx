// Kerangka halaman laporan: tombol kembali, judul, baris filter, dan isi.
// Filter dikirim sebagai children `filter` karena tiap laporan beda —
// sengaja TIDAK bikin komponen filter generik yang harus dipaksa muat semuanya.
import Link from "next/link";
import type { ReactNode } from "react";
import { UnduhLaporan } from "./UnduhLaporan";
import { Suspense } from "react";
import { ReportPresets } from "./ReportPresets";
import { ReportColumns, ReportColumnsFilterInput } from "./ReportColumns";
import { reportFilterDefaults } from "@/lib/report-filter-defaults";
import { InputTampil, LaporanBelumDitampilkan } from "./GerbangLaporan";

export function LaporanPage({
  icon, title, desc, filter, ringkasan, children, siap, unduhTampilan = true, pilihKolom = false, aksi, kembali = { href: "/laporan", label: "Daftar Laporan" },
}: {
  icon: string;
  title: string;
  desc: string;
  filter?: ReactNode;
  ringkasan?: ReactNode;
  children?: ReactNode;
  /**
   * A1 (meeting 12 Nov 2026): false = pengguna belum menekan Tampilkan. Halaman
   * WAJIB tidak menarik data laporan saat false; isi diganti petunjuk kosong.
   * Lihat `laporanDiminta` di src/lib/report-gate.ts.
   */
  siap: boolean;
  /** Paginated financial reports use their complete server export instead. */
  unduhTampilan?: boolean;
  /** Allow saved column choices even when this report has its own full export. */
  pilihKolom?: boolean;
  /** Tombol tautan tambahan di baris toolbar (mis. laporan terkait); selalu tampil, tidak ikut tercetak. */
  aksi?: ReactNode;
  /** Tombol kembali di kiri atas. Bawaan: Daftar Laporan; laporan yang menunya ada di modul lain (mis. Grooming Loyalti di CRM) menggantinya. */
  kembali?: { href: string; label: string };
}) {
  const pilihanKolom = siap && (unduhTampilan || pilihKolom);
  return (
    <div data-report-page>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
        <Link href={kembali.href} className="back-btn"><i className="ti ti-arrow-left" /> {kembali.label}</Link>
        <div style={{ width: 34, height: 34, borderRadius: 9, background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className={`ti ${icon}`} style={{ fontSize: 18, color: "#2563eb" }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>{title}</div>
          <div style={{ fontSize: 11, color: "var(--tm)" }}>{desc}</div>
        </div>
      </div>

      {/* Satu baris alat: unduh + konfigurasi tersimpan (terlipat). Dulu dua kotak
          besar yang makan setengah layar sebelum filter (keluhan Andri 29 Okt). */}
      <div data-report-toolbar className="no-print" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        {siap && unduhTampilan && <UnduhLaporan judul={title} inline />}
        {aksi}
        <Suspense fallback={null}><ReportPresets title={title} appliedDefaults={reportFilterDefaults(filter)} compact /></Suspense>
      </div>

      {filter && (
        <form data-report-filters className="crm-sec" style={{ marginBottom: 8, padding: "10px 12px" }}>
          {/* Tetap bawa pilihan kolom walau laporan belum ditampilkan. */}
          {(unduhTampilan || pilihKolom) && <Suspense fallback={null}><ReportColumnsFilterInput /></Suspense>}
          <InputTampil />
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>{filter}</div>
        </form>
      )}

      {!siap ? <div id="laporan-isi"><LaporanBelumDitampilkan /></div> : pilihanKolom ? <Suspense fallback={<div id="laporan-isi">{ringkasan && <div style={{ marginBottom: 12 }}>{ringkasan}</div>}{children}</div>}>
        <ReportColumns>{ringkasan && <div style={{ marginBottom: 12 }}>{ringkasan}</div>}{children}</ReportColumns>
      </Suspense> : <div id="laporan-isi">{ringkasan && <div style={{ marginBottom: 12 }}>{ringkasan}</div>}{children}</div>}
    </div>
  );
}

// Kartu angka ringkas di atas tabel — yang pertama dilihat sebelum baris detail.
export function KartuAngka({ items }: { items: { label: string; nilai: string; warna?: string }[] }) {
  return (
    <div className="crm-sec" style={{ display: "flex", gap: 26, flexWrap: "wrap", marginBottom: 0 }}>
      {items.map((k) => (
        <div key={k.label} data-report-row>
          <div style={{ fontSize: 9.5, color: "var(--td)", textTransform: "uppercase", letterSpacing: .3 }}>{k.label}</div>
          <div style={{ fontSize: 17, fontWeight: 800, color: k.warna ?? "var(--sb)" }}>{k.nilai}</div>
        </div>
      ))}
    </div>
  );
}

export function TabelKosong({ kolom, pesan }: { kolom: number; pesan: string }) {
  return (
    <tr>
      <td colSpan={kolom} style={{ textAlign: "center", color: "var(--td)", padding: "22px 0", fontSize: 11 }}>
        {pesan}
      </td>
    </tr>
  );
}
