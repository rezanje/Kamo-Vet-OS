"use client";

import { useEffect, useMemo, useState, type ReactNode, type CSSProperties, type Dispatch, type SetStateAction } from "react";
import { NumberInput } from "@/components/NumberInput";
import { PetunjukSatuan, SatuanBesar } from "@/components/SatuanHitung";
import { teksKemasan } from "@/lib/opname-jumlah-tak-wajar";
import type { HasilBaris, TotalLangsung } from "@/lib/opname-hitung-langsung";
import type { BarisHitung } from "./HitungForm";
import type { StateLangsung } from "./useHitungLangsung";

// Tabel hitung "seperti Excel": Barang | Sistem | Hitungan | Selisih | HPP satuan | Nilai HPP | Harga jual | Nilai jual | Kunci.
// Selisih dan nilai dihitung ULANG pada setiap ketukan (useHitungLangsung). Layar sempit (HP) memakai kartu per barang.
// Isian yang belum ditekan Kunci hanya ada di layar ini; yang tersimpan hanya hitungan yang sudah dikunci.

const qty = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("id-ID", { maximumFractionDigits: 4 }));
const rpAngka = (n: number) => Math.round(Math.abs(n)).toLocaleString("id-ID");
export const rpBertanda = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n < 0 ? "−" : n > 0 ? "+" : ""}Rp ${rpAngka(n)}`);
export const rpPolos = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}Rp ${rpAngka(n)}`);
const selisihTeks = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("id-ID", { maximumFractionDigits: 4 })}`;

export const WARNA_ARAH = {
  kurang: { bg: "#fee2e2", fg: "#b91c1c", border: "#fca5a5" },
  lebih: { bg: "#dbeafe", fg: "#1d4ed8", border: "#93c5fd" },
  sama: { bg: "#dcfce7", fg: "#15803d", border: "#86efac" },
  belum: { bg: "#f3f4f6", fg: "#6b7280", border: "#d1d5db" },
} as const;

export function LencanaSelisih({ h, unit }: { h: HasilBaris; unit: string }) {
  const w = h.arah ? WARNA_ARAH[h.arah] : WARNA_ARAH.belum;
  // kurang: "−3 PCS · kurang"; lebih: "+4 PCS · lebih" (tanda dan kata, supaya tidak tertukar)
  const teks = !h.dihitung ? "belum dihitung" : h.arah === "sama" ? "sama" : `${selisihTeks(h.selisih ?? 0)} ${unit} · ${h.arah}`.replace(/\s+/g, " ").trim();
  return (
    <span data-selisih data-arah={h.arah ?? "belum"} style={{ display: "inline-block", padding: "2px 9px", borderRadius: 999, fontSize: 12, fontWeight: 800, background: w.bg, color: w.fg, border: `1px solid ${w.border}`, whiteSpace: "nowrap" }}>
      {teks}
    </span>
  );
}

function useLayarSempit(batas = 760): boolean {
  const [sempit, setSempit] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(max-width: ${batas}px)`);
    const ubah = () => setSempit(mq.matches);
    ubah();
    mq.addEventListener?.("change", ubah);
    return () => mq.removeEventListener?.("change", ubah);
  }, [batas]);
  return sempit;
}

type Fokus = "semua" | "bermasalah" | "belum";
const HALAMAN = 150;

const tombolKunci: CSSProperties = { fontSize: 12, padding: "6px 12px", borderRadius: 8, cursor: "pointer", border: "1.5px solid #15803d", background: "#15803d", color: "#fff", fontWeight: 700, minHeight: 34 };
const tombolBuka: CSSProperties = { fontSize: 12, padding: "6px 12px", borderRadius: 8, cursor: "pointer", border: "1.5px solid #f59e0b", background: "#fff", color: "#b45309", fontWeight: 700, minHeight: 34 };

function TombolAksi({ r, terkunci, pending, onKunci, onBuka, lebar }: { r: BarisHitung; terkunci: boolean; pending: boolean; onKunci: (r: BarisHitung) => void; onBuka: (r: BarisHitung) => void; lebar?: boolean }) {
  const gaya = lebar ? { width: "100%", minHeight: 44, fontSize: 14 } : {};
  return terkunci
    ? <button type="button" onClick={() => onBuka(r)} disabled={pending} data-aksi="buka" style={{ ...tombolBuka, ...gaya }}><i className="ti ti-lock-open" /> Buka</button>
    : <button type="button" onClick={() => onKunci(r)} disabled={pending} data-aksi="kunci" style={{ ...tombolKunci, ...gaya }}><i className="ti ti-lock" /> Kunci</button>;
}

export function HitungTabelLangsung({ tampil, kunci, isian, setIsian, pending, onKunci, onBuka, langsung, orderId, infoBarang }: {
  /** baris yang lolos saringan pencarian/kategori/urutan milik HitungForm */
  tampil: BarisHitung[];
  kunci: Record<string, number>;
  isian: Record<string, string>;
  setIsian: Dispatch<SetStateAction<Record<string, string>>>;
  pending: boolean;
  onKunci: (r: BarisHitung) => void;
  onBuka: (r: BarisHitung) => void;
  langsung: StateLangsung;
  orderId: string;
  /** keterangan tambahan di bawah nama barang (mis. "Dikunci oleh ..." dari PR petugas SO); tidak diisi = tidak ada */
  infoBarang?: (itemId: string, terkunci: boolean) => ReactNode;
}) {
  const sempit = useLayarSempit();
  const [fokus, setFokus] = useState<Fokus>("semua");
  const [batas, setBatas] = useState(HALAMAN);
  const { hasil, total, stokBerubah } = langsung;

  const daftar = useMemo(() => {
    const ada = tampil.filter((r) => hasil.has(r.item_id));
    const lolos = ada.filter((r) => {
      const h = hasil.get(r.item_id)!;
      return fokus === "semua" || (fokus === "bermasalah" ? h.bermasalah : !h.dihitung);
    });
    // yang bermasalah (HPP kosong / hitungan perlu diulang) naik ke atas; urutan lain dipertahankan
    return fokus === "semua" ? [...lolos.filter((r) => hasil.get(r.item_id)!.bermasalah && hasil.get(r.item_id)!.dihitung), ...lolos.filter((r) => !(hasil.get(r.item_id)!.bermasalah && hasil.get(r.item_id)!.dihitung))] : lolos;
  }, [tampil, hasil, fokus]);
  const tanpaData = tampil.length - tampil.filter((r) => hasil.has(r.item_id)).length;
  const belumBaris = useMemo(() => tampil.filter((r) => hasil.has(r.item_id) && !hasil.get(r.item_id)!.dihitung), [tampil, hasil]);
  const lihat = daftar.slice(0, batas);
  // Nomor urut dalam daftar yang tampil (tanpa kenaikan baris bermasalah): dasar Enter -> baris berikutnya.
  const urutan = useMemo(() => new Map(tampil.map((r, i) => [r.item_id, i])), [tampil]);

  const ubahIsian = (id: string, nilai: string) => setIsian((m) => ({ ...m, [id]: nilai }));
  const lompat = () => {
    setFokus("bermasalah");
    setTimeout(() => document.getElementById("hl-bermasalah")?.scrollIntoView?.({ block: "start" }), 0);
  };
  const fokusBarang = (id: string) => {
    setFokus("semua");
    setTimeout(() => document.getElementById(`fisik-${id}`)?.focus(), 0);
  };
  const dapatDiunduh = langsung.data.peran_lihat === "OWNER" || langsung.data.peran_lihat === "FINANCE";

  return (
    <div data-hitung-langsung data-peran={langsung.data.peran_lihat} data-tata-letak={sempit ? "kartu" : "tabel"}>
      <KotakTotal total={total} />
      <div role="note" data-langsung-catatan style={{ fontSize: 11, color: "#1e3a8a", background: "#eff6ff", border: ".5px solid #93c5fd", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
        <i className="ti ti-bolt" /> <strong>Selisih dihitung langsung saat Anda mengetik</strong> (perkiraan: nilai HPP dari lapisan stok sekarang dengan tanggal hari ini; angka final = kuitansi saat SO diposting, tanggal posting yang lain bisa memberi biaya berbeda).
        Isian yang <strong>belum ditekan Kunci hanya ada di layar ini</strong> dan hilang bila halaman ditutup; yang tersimpan hanya hitungan yang sudah dikunci.
        Barang yang sudah dikunci memakai stok sistem saat dikunci pertama (tidak berubah walau ada penjualan).
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8, fontSize: 11 }}>
        <span data-diperbarui style={{ color: langsung.galat ? "#b45309" : "var(--tm)" }}>
          <i className={`ti ${langsung.memuat ? "ti-loader" : "ti-clock"}`} />{" "}
          {langsung.galat ? `${langsung.galat} (angka lama masih tampil)` : langsung.terakhir ? `Stok sistem diperbarui ${langsung.terakhir.toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" })} · otomatis tiap 20 detik` : "Memuat…"}
        </span>
        <button type="button" className="btn-def" onClick={langsung.segarkan} disabled={langsung.memuat} data-aksi="segarkan" style={{ padding: "4px 10px", fontSize: 11 }}><i className="ti ti-refresh" /> Segarkan sekarang</button>
        {dapatDiunduh && <a className="btn-def" href={`/laporan/hasil-opname/selisih/${orderId}`} style={{ padding: "4px 10px", fontSize: 11, textDecoration: "none" }} data-aksi="unduh"><i className="ti ti-download" /> Excel/CSV (Owner/Finance)</a>}
        {stokBerubah.size > 0 && <span data-stok-berubah style={{ background: "#fef3c7", color: "#92400e", borderRadius: 6, padding: "2px 8px", fontWeight: 700 }}><i className="ti ti-alert-triangle" /> {stokBerubah.size} barang: stok sistem berubah sejak layar dibuka (ada penjualan/barang masuk)</span>}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }} role="group" aria-label="Saring baris">
        {([["semua", "Semua"], ["bermasalah", `Bermasalah (${total.jumlahBermasalah})`], ["belum", `Belum dihitung (${total.jumlahBelum})`]] as const).map(([k, label]) => (
          <button key={k} type="button" data-fokus={k} aria-pressed={fokus === k} onClick={() => { setFokus(k); setBatas(HALAMAN); }} className="btn-def"
            style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderColor: fokus === k ? "var(--sb, #1e2b4f)" : undefined, background: fokus === k ? "#e8edf8" : "#fff" }}>{label}</button>
        ))}
        {total.jumlahBermasalah > 0 && (
          <button type="button" data-aksi="lompat-bermasalah" onClick={lompat} className="btn-def" style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, color: "#b91c1c", borderColor: "#fca5a5", background: "#fef2f2" }}>
            <i className="ti ti-alert-circle" /> Lompat ke bermasalah
          </button>
        )}
      </div>
      {total.jumlahBermasalah > 0 && (
        <div role="alert" data-bermasalah-banner style={{ fontSize: 11.5, color: "#b91c1c", background: "#fef2f2", border: ".5px solid #fca5a5", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
          <i className="ti ti-alert-circle" /> {total.jumlahBermasalah} barang bermasalah{total.jumlahHppKosong > 0 ? `, ${total.jumlahHppKosong} tanpa harga modal / HPP kosong (SO tetap bisa diposting: nilai Rp 0, barangnya dicatat; isi HPP nanti)` : ""}
          {total.jumlahPerluUlang > 0 ? `, ${total.jumlahPerluUlang} hitungan perlu diulang (stok sudah berkurang lebih dari selisih)` : ""}
          {total.jumlahSaldoTakKonsisten > 0 ? `, ${total.jumlahSaldoTakKonsisten} dengan saldo stok tidak sama dengan jumlah lapisan (SO tidak dapat diposting; rekonsiliasi dahulu)` : ""}. Baris bermasalah ditaruh di atas.
        </div>
      )}
      {langsung.data.peringatan.length > 0 && (
        <div role="alert" data-peringatan-so style={{ fontSize: 11.5, color: "#b91c1c", background: "#fef2f2", border: ".5px solid #fca5a5", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
          <i className="ti ti-alert-circle" /> Posting SO ini akan ditolak: {langsung.data.peringatan.join("; ")}.
        </div>
      )}
      {total.jumlahSistemMinus > 0 && (
        <div role="note" data-sistem-minus-banner style={{ fontSize: 11.5, color: "#b45309", background: "#fffbeb", border: ".5px solid #fcd34d", borderRadius: 8, padding: "6px 10px", marginBottom: 8 }}>
          <i className="ti ti-info-circle" /> {total.jumlahSistemMinus} barang punya stok sistem MINUS. Selisih dihitung terhadap angka minus itu (hitungan 0 terhadap sistem −83 = lebih 83); hitung ulang fisiknya dengan teliti.
        </div>
      )}
      {tanpaData > 0 && <div data-tanpa-data style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 6 }}>{tanpaData} barang tidak punya data hitung langsung (bukan bagian tugas Anda atau belum dimuat); kolom nilainya tidak ditampilkan.</div>}

      <div id="hl-bermasalah" />
      {sempit ? (
        <div data-daftar-kartu style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {lihat.map((r) => <KartuBarang key={r.item_id} urut={urutan.get(r.item_id) ?? 0} r={r} h={hasil.get(r.item_id)!} locked={kunci[r.item_id] !== undefined} berubah={stokBerubah.has(r.item_id)} nilai={isian[r.item_id] ?? ""} ubah={ubahIsian} pending={pending} onKunci={onKunci} onBuka={onBuka} info={infoBarang?.(r.item_id, kunci[r.item_id] !== undefined)} />)}
        </div>
      ) : (
        <div style={{ overflowX: "auto", maxHeight: 560, overflowY: "auto" }} data-daftar-tabel>
          <style>{".hl-tbl th,.hl-tbl td{padding:6px 5px !important}"}</style>
          <table className="tbl hl-tbl" style={{ minWidth: 880, borderCollapse: "separate", borderSpacing: 0 }}>
            <thead>
              <tr>
                <th style={{ position: "sticky", left: 0, top: 0, zIndex: 3, minWidth: 172, background: "var(--sb, #1e2b4f)" }}>Barang</th>
                {["Sistem", "Hitungan", "Selisih", "HPP satuan", "Nilai HPP", "Harga jual", "Nilai jual"].map((k) => <th key={k} style={{ textAlign: "right", position: "sticky", top: 0, zIndex: 2, background: "var(--sb, #1e2b4f)" }}>{k}</th>)}
                <th style={{ width: 84, position: "sticky", top: 0, zIndex: 2, background: "var(--sb, #1e2b4f)" }}>Kunci</th>
              </tr>
            </thead>
            <tbody>
              {lihat.map((r) => <BarisTabel key={r.item_id} urut={urutan.get(r.item_id) ?? 0} r={r} h={hasil.get(r.item_id)!} locked={kunci[r.item_id] !== undefined} berubah={stokBerubah.has(r.item_id)} nilai={isian[r.item_id] ?? ""} ubah={ubahIsian} pending={pending} onKunci={onKunci} onBuka={onBuka} info={infoBarang?.(r.item_id, kunci[r.item_id] !== undefined)} />)}
              {lihat.length === 0 && <tr><td colSpan={9} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 12 }}>{tampil.length === 0 ? "Tidak ada barang cocok saringan." : "Tidak ada baris untuk pilihan ini."}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {daftar.length > lihat.length && (
        <button type="button" className="btn-def" data-aksi="tampil-lagi" onClick={() => setBatas((b) => b + HALAMAN)} style={{ marginTop: 8, padding: "7px 14px", fontSize: 12, fontWeight: 700 }}>
          Tampilkan {Math.min(HALAMAN, daftar.length - lihat.length)} barang lagi ({lihat.length} dari {daftar.length})
        </button>
      )}

      <BlokBelum belum={belumBaris} hasil={hasil} total={total} onPilih={fokusBarang} />
    </div>
  );
}

function KotakTotal({ total }: { total: TotalLangsung }) {
  const kotak = (judul: string, warna: { bg: string; fg: string; border: string }, utama: string, rinci: string[], dataKey: string) => (
    <div data-total={dataKey} style={{ flex: "1 1 190px", background: warna.bg, border: `1px solid ${warna.border}`, borderRadius: 10, padding: "8px 12px", minWidth: 170 }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: warna.fg, letterSpacing: ".04em", textTransform: "uppercase" }}>{judul}</div>
      <div style={{ fontSize: 18, fontWeight: 800, color: warna.fg }}>{utama}</div>
      {rinci.map((t) => <div key={t} style={{ fontSize: 11, color: warna.fg }}>{t}</div>)}
    </div>
  );
  return (
    <div data-total-langsung style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
      {kotak("Minus (kurang)", WARNA_ARAH.kurang, `${total.jumlahKurang} barang · −${qty(total.minusQty)}`, [`HPP ${rpPolos(-total.minusHpp)}`, `Harga jual ${rpPolos(-total.minusJual)}`], "minus")}
      {kotak("Plus (lebih)", WARNA_ARAH.lebih, `${total.jumlahLebih} barang · +${qty(total.plusQty)}`, [`HPP ${rpBertanda(total.plusHpp)}`, `Harga jual ${rpBertanda(total.plusJual)}`], "plus")}
      {kotak("Neto (plus − minus)", total.netoHpp < 0 ? WARNA_ARAH.kurang : total.netoHpp > 0 ? WARNA_ARAH.lebih : WARNA_ARAH.sama, `${total.jumlahDihitung} dihitung · ${total.netoQty > 0 ? "+" : total.netoQty < 0 ? "−" : ""}${qty(Math.abs(total.netoQty))}`, [`HPP ${rpBertanda(total.netoHpp)}`, `Harga jual ${rpBertanda(total.netoJual)}`], "neto")}
      {kotak("Belum dihitung", WARNA_ARAH.belum, `${total.jumlahBelum} barang`, [`stok sistem ${qty(total.belumQty)}`, `potensi HPP ${rpPolos(total.belumPotensiHpp)} (tidak dianggap nol)`], "belum")}
    </div>
  );
}

function BlokBelum({ belum, hasil, total, onPilih }: { belum: BarisHitung[]; hasil: Map<string, HasilBaris>; total: TotalLangsung; onPilih: (id: string) => void }) {
  const [buka, setBuka] = useState(false);
  if (belum.length === 0) return <div data-blok-belum="kosong" style={{ marginTop: 12, fontSize: 12, color: "#15803d", fontWeight: 700 }}><i className="ti ti-circle-check" /> Semua barang sudah dihitung.</div>;
  const tampilkan = buka ? belum : belum.slice(0, 12);
  return (
    <section data-blok-belum="ada" aria-label="Belum dihitung" style={{ marginTop: 14, border: "1px dashed #9ca3af", borderRadius: 10, padding: "10px 12px", background: "#f9fafb" }}>
      <div style={{ fontWeight: 800, fontSize: 13, color: "#374151" }}>Belum dihitung: {belum.length} barang</div>
      <div style={{ fontSize: 11, color: "#6b7280", marginBottom: 6 }}>
        Stok sistem {qty(total.belumQty)}, potensi HPP {rpPolos(total.belumPotensiHpp)}, potensi harga jual {rpPolos(total.belumPotensiJual)}. Barang yang tidak dihitung <strong>tidak dianggap nol</strong> dan tidak masuk total minus/plus; stoknya tidak diubah.
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        {tampilkan.map((r) => {
          const h = hasil.get(r.item_id)!;
          return (
            <li key={r.item_id} data-belum-item style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, flexWrap: "wrap" }}>
              <button type="button" className="btn-def" onClick={() => onPilih(r.item_id)} style={{ padding: "3px 8px", fontSize: 11 }}>Isi</button>
              <span style={{ flex: "1 1 160px" }}>{r.name} <span style={{ color: "#9ca3af" }}>{r.code}</span></span>
              <span style={{ color: "#6b7280" }}>sistem {qty(h.stok)} {r.unit.trim()}</span>
              {h.hppKosong && <span style={{ color: "#b91c1c", fontWeight: 700 }}>HPP kosong</span>}
            </li>
          );
        })}
      </ul>
      {belum.length > 12 && <button type="button" className="btn-def" data-aksi="belum-lengkap" onClick={() => setBuka((b) => !b)} style={{ marginTop: 6, padding: "4px 10px", fontSize: 11 }}>{buka ? "Ringkas" : `Tampilkan semua ${belum.length}`}</button>}
    </section>
  );
}

type Aksi = { info?: ReactNode; urut: number; r: BarisHitung; h: HasilBaris; locked: boolean; berubah: boolean; nilai: string; ubah: (id: string, v: string) => void; pending: boolean; onKunci: (r: BarisHitung) => void; onBuka: (r: BarisHitung) => void };

function warnaBaris(h: HasilBaris, locked: boolean, berubah: boolean): string | undefined {
  if (h.bermasalah && h.dihitung) return "#fef2f2";
  if (berubah || (h.bergerak !== null && h.bergerak !== 0 && locked)) return "#fffbeb";
  return locked ? "#f0fdf4" : undefined;
}

function SelSistem({ h, unit }: { h: HasilBaris; unit: string }) {
  return (
    <div data-sel="sistem" style={{ textAlign: "right", lineHeight: 1.25 }}>
      <div data-sistem-nilai style={{ fontSize: 14, fontWeight: 800, color: h.sistem < 0 ? "#b91c1c" : undefined }}>{qty(h.sistem)} <span style={{ fontSize: 10, color: "var(--tm)", fontWeight: 600 }}>{unit}</span></div>
      {h.sistem < 0 && <div data-sistem-minus style={{ fontSize: 9.5, color: "#b91c1c", fontWeight: 700 }}>stok sistem MINUS</div>}
      <div style={{ fontSize: 9.5, color: "var(--tm)" }}>{h.terkunci ? "saat dikunci" : h.terjual !== null ? "foto kunci pertama" : "stok sekarang"}</div>
      {h.terjual !== null && (h.terjual > 0 || (h.bergerak ?? 0) !== 0) && (
        <div data-terjual style={{ fontSize: 9.5, color: "#92400e", fontWeight: 700, whiteSpace: "nowrap" }}>terjual sejak kunci {qty(h.terjual)}{h.bergerak !== null ? ` · stok kini ${qty(h.stok)}` : ""}</div>
      )}
    </div>
  );
}

function Masalah({ h }: { h: HasilBaris }) {
  if (!h.bermasalah) return null;
  return (
    <div data-masalah style={{ fontSize: 10, color: "#b91c1c", fontWeight: 700, marginTop: 2 }}>
      {h.hppKosong ? (h.dihitung ? "HPP kosong: lolos dengan nilai Rp 0 (isi HPP nanti)" : "HPP kosong (stok ada, harga modal belum ada)") : ""}
      {h.perluUlang ? " Hitungan perlu diulang (stok sudah lebih kecil dari selisih)" : ""}
      {h.tidakValid ? " Barang nonaktif/bukan persediaan" : ""}
      {h.dihitung && h.saldoTakKonsisten ? " Saldo stok tidak sama dengan jumlah lapisan: SO tidak dapat diposting (rekonsiliasi dahulu)" : ""}
    </div>
  );
}

function BarisTabel({ urut, r, h, locked, berubah, nilai, ubah, pending, onKunci, onBuka, info }: Aksi) {
  const unit = r.unit.trim();
  const kemasan = teksKemasan(unit, r.turunan);
  const lat = warnaBaris(h, locked, berubah);
  return (
    <tr data-baris={r.item_id} data-bermasalah={h.bermasalah && h.dihitung ? "ya" : undefined} data-stok-berubah={berubah ? "ya" : undefined} style={lat ? { background: lat } : undefined}>
      <td style={{ position: "sticky", left: 0, zIndex: 1, background: lat ?? "#fff", minWidth: 172, maxWidth: 210 }}>
        <div style={{ fontSize: 12, fontWeight: 600, overflowWrap: "anywhere", lineHeight: 1.3 }}>{r.name}</div>
        <div style={{ fontSize: 10, color: "var(--tm)" }}>{r.code} · {r.kategori}</div>
        {kemasan && <div data-isi-kemasan style={{ fontSize: 10, color: "var(--tm)" }}>Isi kemasan: {kemasan}</div>}
        <Masalah h={h} />
        {info}
      </td>
      <td style={{ textAlign: "right", minWidth: 104 }}><SelSistem h={h} unit={unit} /></td>
      <td style={{ textAlign: "right" }}>
        {locked ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span data-hitungan-terkunci style={{ fontSize: 16, fontWeight: 800, color: "#15803d" }}>{qty(h.hitungan)}</span><SatuanBesar unit={unit} />
          </span>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 3 }}>
            <PetunjukSatuan unit={unit} htmlFor={`fisik-${r.item_id}`} />
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <NumberInput className="fi" type="number" min={0} step="any" inputMode="decimal" enterKeyHint="next" data-hitung-fisik={String(urut)} id={`fisik-${r.item_id}`} placeholder="—"
                aria-label={`Jumlah fisik ${r.name}${unit ? ` (${unit})` : ""}`} value={nilai} onChange={(e) => ubah(r.item_id, e.target.value)}
                style={{ width: 88, textAlign: "right", fontSize: 15, fontWeight: 700 }} />
              <SatuanBesar unit={unit} />
            </div>
          </div>
        )}
      </td>
      <td style={{ textAlign: "right" }}><LencanaSelisih h={h} unit={unit} /></td>
      <td data-sel="hpp-satuan" style={{ textAlign: "right", fontSize: 11, whiteSpace: "nowrap" }} title={h.hppSumber ?? undefined}>{h.hppSatuan === null ? "—" : h.hppKosong ? <span style={{ color: "#b91c1c", fontWeight: 700 }}>kosong</span> : rpPolos(h.hppSatuan)}</td>
      <td data-sel="nilai-hpp" style={{ textAlign: "right", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap", color: h.arah === "kurang" ? "#b91c1c" : h.arah === "lebih" ? "#1d4ed8" : undefined }}>{h.dihitung ? rpBertanda(h.nilaiHpp) : <span style={{ color: "#9ca3af", fontWeight: 400 }}>—</span>}</td>
      <td data-sel="harga-jual" style={{ textAlign: "right", fontSize: 11, whiteSpace: "nowrap" }}>{rpPolos(h.hargaJual)}</td>
      <td data-sel="nilai-jual" style={{ textAlign: "right", fontSize: 12, whiteSpace: "nowrap" }}>{h.dihitung ? rpBertanda(h.nilaiJual) : <span style={{ color: "#9ca3af" }}>—</span>}</td>
      <td><TombolAksi r={r} terkunci={locked} pending={pending} onKunci={onKunci} onBuka={onBuka} /></td>
    </tr>
  );
}

function KartuBarang({ urut, r, h, locked, berubah, nilai, ubah, pending, onKunci, onBuka, info }: Aksi) {
  const unit = r.unit.trim();
  const kemasan = teksKemasan(unit, r.turunan);
  const lat = warnaBaris(h, locked, berubah);
  return (
    <article data-kartu={r.item_id} data-bermasalah={h.bermasalah && h.dihitung ? "ya" : undefined} data-stok-berubah={berubah ? "ya" : undefined}
      style={{ border: "1px solid var(--bd, #e5e7eb)", borderRadius: 12, padding: 12, background: lat ?? "#fff" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, overflowWrap: "anywhere", lineHeight: 1.3 }}>{r.name}</div>
          <div style={{ fontSize: 11, color: "var(--tm)" }}>{r.code} · {r.kategori}</div>
          {kemasan && <div data-isi-kemasan style={{ fontSize: 11, color: "var(--tm)" }}>Isi kemasan: {kemasan}</div>}
        </div>
        <LencanaSelisih h={h} unit={unit} />
      </div>
      <Masalah h={h} />
      {info}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10, alignItems: "end" }}>
        <div><div style={{ fontSize: 10.5, color: "var(--tm)", fontWeight: 700 }}>SISTEM</div><SelSistem h={h} unit={unit} /></div>
        <div>
          <label htmlFor={`fisik-${r.item_id}`} style={{ fontSize: 10.5, color: "var(--tm)", fontWeight: 700, display: "block" }}>HITUNGAN ({unit || "satuan"})</label>
          {locked ? (
            <div data-hitungan-terkunci style={{ fontSize: 24, fontWeight: 800, color: "#15803d" }}>{qty(h.hitungan)} <SatuanBesar unit={unit} /></div>
          ) : (
            <NumberInput className="fi" type="number" min={0} step="any" inputMode="decimal" enterKeyHint="next" data-hitung-fisik={String(urut)} id={`fisik-${r.item_id}`} placeholder="—"
              aria-label={`Jumlah fisik ${r.name}${unit ? ` (${unit})` : ""}`} value={nilai} onChange={(e) => ubah(r.item_id, e.target.value)}
              style={{ width: "100%", minHeight: 48, textAlign: "right", fontSize: 22, fontWeight: 800 }} />
          )}
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, marginTop: 10, fontSize: 11 }}>
        <div><div style={{ color: "var(--tm)" }}>HPP satuan</div><div data-sel="hpp-satuan" style={{ fontWeight: 700 }}>{h.hppSatuan === null ? "—" : h.hppKosong ? "kosong" : rpPolos(h.hppSatuan)}</div></div>
        <div><div style={{ color: "var(--tm)" }}>Nilai HPP</div><div data-sel="nilai-hpp" style={{ fontWeight: 800, color: h.arah === "kurang" ? "#b91c1c" : h.arah === "lebih" ? "#1d4ed8" : undefined }}>{h.dihitung ? rpBertanda(h.nilaiHpp) : "—"}</div></div>
        <div><div style={{ color: "var(--tm)" }}>Harga jual</div><div data-sel="harga-jual" style={{ fontWeight: 700 }}>{rpPolos(h.hargaJual)}</div></div>
      </div>
      <div data-sel="nilai-jual" style={{ marginTop: 4, fontSize: 11, color: "var(--tm)" }}>Nilai jual selisih: {h.dihitung ? rpBertanda(h.nilaiJual) : "—"}</div>
      <div style={{ marginTop: 10 }}><TombolAksi r={r} terkunci={locked} pending={pending} onKunci={onKunci} onBuka={onBuka} lebar /></div>
    </article>
  );
}
