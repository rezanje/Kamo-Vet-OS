"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  alasanBendera, ARAH_FILTER, hanyaKurangTanpaHarga, qtyTeks, ringkasFilter, rupiahSelisih, saringBaris, selisihQty, urutkanBaris,
  SELISIH_PATH, type ArahFilter, type BarisSelisih, type UrutanSelisih,
} from "@/lib/opname-selisih-langsung";

// Tabel pantau selisih: saringan minus/plus/sama/belum dihitung/bendera/bergerak, pencarian, urutan, penomoran 100 baris, Excel/CSV dari data yang SAMA
// (server menghitung ulang dengan saringan yang sama), muat ulang manual + otomatis tiap 60 detik (hanya baca). Tidak ada aksi yang mengubah stok.

const kanan = { textAlign: "right" } as const;
const UKURAN = 100;
const SEGARKAN_MS = 60_000;

export function SelisihLangsungTabel({ orderId, baris, stokNolTakTampil }: { orderId: string; baris: BarisSelisih[]; stokNolTakTampil: number }) {
  const router = useRouter();
  const [arah, setArah] = useState<ArahFilter>("semua");
  const [cari, setCari] = useState("");
  const [urut, setUrut] = useState<UrutanSelisih>("nilai");
  const [halaman, setHalaman] = useState(0);
  const [otomatis, setOtomatis] = useState(true);

  useEffect(() => {
    if (!otomatis) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, SEGARKAN_MS);
    return () => clearInterval(t);
  }, [otomatis, router]);

  const tampil = useMemo(() => urutkanBaris(saringBaris(baris, { arah, cari }), urut), [baris, arah, cari, urut]);
  const total = useMemo(() => ringkasFilter(tampil), [tampil]);
  const halamanMaks = Math.max(0, Math.ceil(tampil.length / UKURAN) - 1);
  const h = Math.min(halaman, halamanMaks);
  const potong = tampil.slice(h * UKURAN, (h + 1) * UKURAN);
  const belum = arah === "belum";
  const query = new URLSearchParams({ arah, cari: cari.trim() }).toString();

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <label style={{ fontSize: 11.5 }}>Tampilkan{" "}
          <select aria-label="Saringan selisih" value={arah} onChange={(e) => { setArah(e.target.value as ArahFilter); setHalaman(0); }}>
            {ARAH_FILTER.map((a) => <option key={a.nilai} value={a.nilai}>{a.label}</option>)}
          </select>
        </label>
        <input aria-label="Cari kode atau nama barang" placeholder="Cari kode / nama" value={cari} maxLength={80} onChange={(e) => { setCari(e.target.value); setHalaman(0); }} style={{ minWidth: 160 }} />
        <label style={{ fontSize: 11.5 }}>Urut{" "}
          <select aria-label="Urutan" value={urut} onChange={(e) => setUrut(e.target.value as UrutanSelisih)}>
            <option value="nilai">Nilai terbesar dulu</option><option value="kode">Kode</option>
          </select>
        </label>
        <button type="button" className="btn" onClick={() => router.refresh()}>Muat ulang</button>
        <label style={{ fontSize: 11 }}><input type="checkbox" checked={otomatis} onChange={(e) => setOtomatis(e.target.checked)} /> otomatis tiap 60 detik</label>
        <a className="btn" href={`${SELISIH_PATH}/${encodeURIComponent(orderId)}/unduh?format=xlsx&${query}`}>Unduh Excel</a>
        <a className="btn" href={`${SELISIH_PATH}/${encodeURIComponent(orderId)}/unduh?format=csv&${query}`}>Unduh CSV</a>
      </div>

      {!belum && (
        <div style={{ fontSize: 11.5, marginBottom: 6 }} data-total-filter>
          {total.jumlah} baris tampil · minus {qtyTeks(total.minusQty)} unit (HPP {rupiahSelisih(-total.minusHpp)}, jual {rupiahSelisih(-total.minusJual)}) · plus {qtyTeks(total.plusQty)} unit (HPP {rupiahSelisih(total.plusHpp)}, jual {rupiahSelisih(total.plusJual)}) ·
          neto HPP <b>{rupiahSelisih(total.netoHpp)}</b>, neto jual <b>{rupiahSelisih(total.netoJual)}</b>
        </div>
      )}
      {belum && stokNolTakTampil > 0 && <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 6 }}>{stokNolTakTampil} barang bergudang stok 0 yang belum dihitung tidak ditampilkan.</div>}

      {tampil.length === 0 ? (
        <div style={{ fontSize: 12, color: "var(--tm)", padding: 10 }}>{baris.length === 0 ? "Belum ada hitungan yang dikunci." : "Tidak ada baris yang cocok dengan saringan."}</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 980 }}>
            <thead><tr>
              <th>Kode</th><th>Barang</th>
              {belum ? <><th style={kanan}>Stok sekarang</th><th style={kanan}>Potensi HPP</th><th style={kanan}>Harga jual</th><th style={kanan}>Potensi harga jual</th></> : <>
                <th style={kanan}>Sistem (kunci)</th><th style={kanan}>Hitungan</th><th style={kanan}>Selisih</th><th style={kanan}>Sejak kunci (jual / masuk / keluar lain)</th><th style={kanan}>Stok sekarang</th>
                <th style={kanan}>HPP satuan</th><th style={kanan}>Nilai HPP</th><th style={kanan}>Harga jual</th><th style={kanan}>Nilai harga jual</th></>}
              <th>Catatan</th>
            </tr></thead>
            <tbody>
              {potong.map((b) => {
                const alasan = alasanBendera(b);
                const amber = hanyaKurangTanpaHarga(b);
                return (
                  <tr key={b.item_id} style={alasan.length ? { background: amber ? "#fffbeb" : "#fef2f2" } : undefined} data-baris-tanpa-harga={amber ? "1" : undefined}>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{b.kode}</td>
                    <td style={{ fontSize: 11.5 }}>{b.nama}<span style={{ color: "var(--tm)" }}> · {b.satuan}</span></td>
                    {belum ? <>
                      <td style={{ ...kanan, fontSize: 11.5 }}>{qtyTeks(b.stok_sekarang)}</td><td style={{ ...kanan, fontSize: 11.5 }}>{rupiahSelisih(b.potensi_nilai_hpp)}</td>
                      <td style={{ ...kanan, fontSize: 11.5 }}>{rupiahSelisih(b.harga_jual)}</td><td style={{ ...kanan, fontSize: 11.5 }}>{rupiahSelisih(b.potensi_nilai_jual)}</td></> : <>
                      <td style={{ ...kanan, fontSize: 11.5 }}>{qtyTeks(b.qty_sistem_saat_kunci)}</td><td style={{ ...kanan, fontSize: 11.5 }}>{qtyTeks(b.qty_hitung)}</td>
                      <td style={{ ...kanan, fontSize: 11.5, fontWeight: 700, color: (b.selisih_qty ?? 0) < 0 ? "#b91c1c" : (b.selisih_qty ?? 0) > 0 ? "#15803d" : undefined }}>{selisihQty(b.selisih_qty)}</td>
                      <td style={{ ...kanan, fontSize: 11 }}>{qtyTeks(b.terjual_sejak_kunci)} / {qtyTeks(b.masuk_sejak_kunci)} / {qtyTeks(b.keluar_lain_sejak_kunci)}</td>
                      <td style={{ ...kanan, fontSize: 11.5 }}>{qtyTeks(b.stok_sekarang)}</td>
                      <td style={{ ...kanan, fontSize: 11.5 }} title={b.hpp_sumber ?? undefined}>{b.hpp_satuan_estimasi === null ? "—" : rupiahSelisih(b.hpp_satuan_estimasi)}</td>
                      <td style={{ ...kanan, fontSize: 11.5, fontWeight: 600 }}>{rupiahSelisih(b.nilai_hpp_estimasi)}</td>
                      <td style={{ ...kanan, fontSize: 11.5 }}>{rupiahSelisih(b.harga_jual)}</td><td style={{ ...kanan, fontSize: 11.5, fontWeight: 600 }}>{rupiahSelisih(b.nilai_jual)}</td></>}
                    <td style={{ fontSize: 10.5, color: alasan.length ? (amber ? "#b45309" : "#b91c1c") : "var(--tm)" }}>{alasan.length ? alasan.join("; ") : b.hpp_sumber ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tampil.length > UKURAN && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8, fontSize: 11.5 }}>
          <button type="button" className="btn" disabled={h === 0} onClick={() => setHalaman(h - 1)}>Sebelumnya</button>
          <span>Baris {h * UKURAN + 1}–{Math.min((h + 1) * UKURAN, tampil.length)} dari {tampil.length}</span>
          <button type="button" className="btn" disabled={h >= halamanMaks} onClick={() => setHalaman(h + 1)}>Berikutnya</button>
        </div>
      )}
    </div>
  );
}
