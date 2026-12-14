"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, startTransition, useEffect, useRef } from "react";
import { bangunHrefRentang, labelTanggal, parameterIkut, rentangLaporanDariUrl, rentangPintas } from "@/lib/laporan-error-filter";
import { tandaiLaporanGagal } from "@/lib/menu-last-path";
import { PARAM_TAMPIL } from "@/lib/report-gate";
import { hariIniWIB } from "@/lib/tanggal";

// Batas galat bersama SEMUA laporan di bawah /laporan. Kartu ini menggantikan seluruh halaman, jadi dulu
// formulir tanggal/cabang ikut hilang dan pengguna tidak bisa memilih rentang yang lebih kecil (Andri,
// 14 Des 2026: Rincian Penjualan 1 Nov–12 Des). Sekarang rentang yang gagal ditampilkan bersama formulir ringkas,
// pintasan rentang (WIB), dan tautan ke halaman awal laporan. Pesan galat asli sengaja tidak ditampilkan.
export default function ReportError({ reset }: { error?: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  return <div className="crm-sec">
    <div role="alert">
      <p style={{ margin: "0 0 6px" }}><strong>Laporan belum dapat dibaca lengkap.</strong></p>
      <p style={{ margin: 0 }}>Rentang atau cabang terlalu besar untuk dibaca sekali. Pilih rentang tanggal atau cabang yang lebih kecil, lalu klik Tampilkan.</p>
    </div>
    <Suspense fallback={null}><FilterGalat pathname={pathname} reset={reset} /></Suspense>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
      <button type="button" className="btn-def" onClick={() => startTransition(() => { router.refresh(); reset(); })}>Muat ulang laporan</button>
      {/* <a> biasa (muat ulang penuh): batas galat Next hanya reset bila PATH berubah, bukan bila query berubah. */}
      <a href={pathname}>Kembali ke halaman awal laporan</a>
    </div>
  </div>;
}

function FilterGalat({ pathname, reset }: { pathname: string; reset: () => void }) {
  const params = useSearchParams();
  const search = params.toString();

  // Tandai alamat yang gagal supaya tab, menu Laporan, dan Daftar Laporan tidak membukanya lagi.
  useEffect(() => {
    try { tandaiLaporanGagal(window.sessionStorage, pathname, search); } catch { /* penyimpanan diblokir */ }
  }, [pathname, search]);

  // Batas galat Next baru reset kalau PATH berubah. Klik tab/menu yang membuka alamat polos laporan yang sama
  // hanya mengubah query, jadi kartu ini harus melepas dirinya sendiri begitu query berubah.
  const awal = useRef(search);
  useEffect(() => {
    if (search !== awal.current) startTransition(() => reset());
  }, [search, reset]);

  const rentang = rentangLaporanDariUrl(pathname, params);
  if (!rentang) return null;
  const pintas = rentangPintas(hariIniWIB());
  const dari = rentang.dari ?? pintas.bulanIni.dari;
  const sampai = rentang.sampai ?? pintas.bulanIni.sampai;
  const tautan = (r: { dari: string; sampai: string }) => bangunHrefRentang(pathname, params, rentang, r.dari, r.sampai);
  return <>
    <p style={{ margin: "10px 0 6px", fontSize: 12 }}>
      {rentang.dari && rentang.sampai
        ? <>Rentang {labelTanggal(rentang.dari)} s/d {labelTanggal(rentang.sampai)}</>
        : <>Rentang bawaan {labelTanggal(dari)} s/d {labelTanggal(sampai)}</>}
    </p>
    {/* Formulir GET biasa: Enter di kolom tanggal hanya menampilkan laporan (tidak menyimpan apa pun). */}
    <form method="get" action={pathname} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
      <input type="hidden" name={PARAM_TAMPIL} value="1" />
      {parameterIkut(params).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {rentang.kunciDari === "from" && <input type="hidden" name="preset" value="custom" />}
      <div>
        <label className="flab" htmlFor="galat-dari">Dari tanggal</label>
        <input id="galat-dari" className="fi" type="date" name={rentang.kunciDari} defaultValue={dari} />
      </div>
      <div>
        <label className="flab" htmlFor="galat-sampai">Sampai tanggal</label>
        <input id="galat-sampai" className="fi" type="date" name={rentang.kunciSampai} defaultValue={sampai} />
      </div>
      <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
    </form>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
      <a className="btn-def" style={{ textDecoration: "none" }} href={tautan(pintas.hariIni)}>Hari ini</a>
      <a className="btn-def" style={{ textDecoration: "none" }} href={tautan(pintas.tujuhHari)}>7 hari terakhir</a>
      <a className="btn-def" style={{ textDecoration: "none" }} href={tautan(pintas.bulanIni)}>Bulan ini</a>
    </div>
  </>;
}
