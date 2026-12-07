"use client";

import { NumberInput } from "@/components/NumberInput";
import { draftRecord, draftString } from "@/components/TransactionDraft";
import { PreservedForm, LocalTransactionDraft } from "@/components/LocalTransactionDraft";

import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { SecHeader } from "@/components/SecHeader";
import { bukaKunci, kunciBaris, muatUlangStok, periksaJumlahTakWajar, simpanHasil, simpanLaporan } from "@/app/(app)/pos/opname/actions";
import { KonfirmasiJumlah, PetunjukSatuan, SatuanBesar, type ButirKonfirmasi } from "@/components/SatuanHitung";
import { KonfirmasiSimpanSO } from "@/components/KonfirmasiSimpanSO";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { teksKonfirmasiSimpan, type RingkasanSimpan } from "@/lib/opname-konfirmasi-simpan";
import { teksKemasan, type SatuanTurunan } from "@/lib/opname-jumlah-tak-wajar";
import { hariIniWIB } from "@/lib/tanggal";
import { PESAN_PARTIAL_TOMBOL, PETUNJUK_PARTIAL_HITUNG } from "@/lib/opname-partial-gate";
import { KETERANGAN_LAPORAN, LABEL_SIMPAN_LAPORAN } from "@/lib/opname-laporan";
import type { DataHitung } from "@/lib/opname-hitung-langsung";
import { HitungTabelLangsung } from "./HitungTabelLangsung";
import { useHitungLangsung, type PemuatLangsung } from "./useHitungLangsung";

// Layar hitung untuk petugas toko.
//
// Keputusan pemilik 4 Des 2026 ("SO real time seperti Excel") menggantikan layar buta stok sistem (meeting 14 Agustus): bila database mengizinkan
// pemakai ini menghitung di SO itu, `langsungAwal` memuat stok sistem, HPP dan harga jual dan tabel hitung langsung (HitungTabelLangsung) menampilkan
// Sistem / Hitungan / Selisih / HPP / Harga jual / Nilai yang dihitung ulang pada setiap ketukan. Tanpa data itu (ditolak database, belum terpasang,
// gagal dimuat) layar jatuh ke tampilan lama: petugas hanya mengisi hitungan, tanpa angka sistem.

export type BarisHitung = {
  item_id: string;
  code: string;
  name: string;
  unit: string;
  kategori: string;
  sell_price: number;
  /** Satuan lain barang ini dari item_units (factor = isi dalam satuan dasar). Kosong/tidak ada = tidak ditampilkan. */
  turunan?: SatuanTurunan[];
};

type Urut = "nama" | "kategori" | "harga";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

export function HitungForm({
  orderId,
  rows,
  terkunci,
  kembali = "kasir",
  blokirSimpan = false,
  modeLaporan = false,
  langsungAwal = null,
  muatLangsung,
  infoBarang,
  dikunciOleh = {},
  wajibPetugas = false,
}: {
  orderId: string;
  rows: BarisHitung[];
  terkunci: Record<string, number>;
  /** Layar asal: kasir petshop, atau modul Persediaan (gudang klinik / DC). */
  kembali?: "kasir" | "pos";
  /** Pagar darurat SO partial: SO sebagian hanya laporan, tombol "Simpan semua & sesuaikan stok" dinonaktifkan; hitung dan Kunci tetap jalan. */
  blokirSimpan?: boolean;
  /** SO sebagian = LAPORAN SAJA: tombol "Simpan laporan" (tidak mengubah stok/jurnal). Mengalahkan blokirSimpan. */
  modeLaporan?: boolean;
  /** Data hitung langsung dari database (opname_hitung_langsung); null = tampilan lama tanpa kolom langsung. */
  langsungAwal?: DataHitung | null;
  /** Pemuat ulang berkala (server action) untuk stok sistem dan "terjual sejak kunci". */
  muatLangsung?: PemuatLangsung;
  /** Keterangan tambahan di bawah nama barang pada tabel/kartu langsung (titik sambung untuk PR lain, mis. "Dikunci oleh ..."). */
  infoBarang?: (itemId: string, terkunci: boolean) => ReactNode;
  /** Barang -> nama pengunci terakhir (jejak server). Hanya tampilan; kosong = tidak ditampilkan. */
  dikunciOleh?: Record<string, string>;
  /** SO ini mewajibkan petugas: Buka kunci harus disertai alasan (database yang memutuskan; ini hanya meminta alasannya). */
  wajibPetugas?: boolean;
}) {
  const router = useRouter();
  const tertutup = blokirSimpan && !modeLaporan;
  const [pending, start] = useTransition();
  const [kunci, setKunci] = useState<Record<string, number>>(terkunci);
  const [isian, setIsian] = useState<Record<string, string>>({});
  const [pesan, setPesan] = useState<string | null>(null);
  // Barang yang dikunci di layar ini oleh akun yang sedang login (namanya belum ada di jejak yang dimuat saat halaman dibuka).
  const [kunciSaya, setKunciSaya] = useState<Record<string, true>>({});
  const [cari, setCari] = useState("");
  const [kategori, setKategori] = useState("");
  const [urut, setUrut] = useState<Urut>("nama");
  const [sisaSaja, setSisaSaja] = useState(false);
  // Jumlah janggal (mis. 1000 padahal maksudnya 1) wajib dikonfirmasi sebelum dikunci / disimpan.
  const [konfirmasi, setKonfirmasi] = useState<{ butir: ButirKonfirmasi[]; lanjut: () => void; fokusId: string } | null>(null);
  // Jumlah per barang yang sudah diperiksa/dikonfirmasi di layar ini; berubah angka = diperiksa lagi.
  const [diperiksa, setDiperiksa] = useState<Record<string, number>>({});
  // Konfirmasi akhir "Simpan hasil SO?" (SELALU, sebelum aksi server). Satu-satunya jalan ke simpanHasil/simpanLaporan.
  const [akhir, setAkhir] = useState<{ ringkasan: RingkasanSimpan; kirim: () => void } | null>(null);
  // Izin kirim sekali pakai: HANYA diberikan oleh tombol "Ya, simpan" pada dialog konfirmasi, tepat sebelum requestSubmit(). Pengiriman form lain (Enter, IME, tombol Go HP, requestSubmit dari tempat lain) tidak punya izin dan ditolak.
  const izinKirim = useRef(false);
  const tombolSimpan = useRef<HTMLButtonElement>(null);

  const daftarKategori = useMemo(
    () => [...new Set(rows.map((r) => r.kategori).filter(Boolean))].sort(),
    [rows],
  );

  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    const hasil = rows.filter((r) =>
      (!kategori || r.kategori === kategori) &&
      (!sisaSaja || kunci[r.item_id] === undefined) &&
      (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)));
    const urutkan: Record<Urut, (a: BarisHitung, b: BarisHitung) => number> = {
      nama: (a, b) => a.name.localeCompare(b.name),
      kategori: (a, b) => a.kategori.localeCompare(b.kategori) || a.name.localeCompare(b.name),
      harga: (a, b) => b.sell_price - a.sell_price,
    };
    return [...hasil].sort(urutkan[urut]);
  }, [rows, cari, kategori, urut, sisaSaja, kunci]);

  const langsung = useHitungLangsung({ awal: langsungAwal, muat: muatLangsung, kunci, isian });
  const jumlahKunci = Object.keys(kunci).length;
  const jumlahIsi = rows.filter((r) => kunci[r.item_id] === undefined && isian[r.item_id]?.trim()).length;
  const belum = rows.length - jumlahKunci - jumlahIsi;

  const fokusInput = (itemId: string) => {
    setTimeout(() => document.getElementById(`fisik-${itemId}`)?.focus(), 0);
  };

  const butirDari = (ids: string[], jumlah: Record<string, number>): ButirKonfirmasi[] =>
    ids.flatMap((id) => {
      const r = rows.find((x) => x.item_id === id);
      return r ? [{ id, nama: r.name, jumlah: jumlah[id], satuan: r.unit }] : [];
    });

  const kunciSekarang = async (r: BarisHitung, qty: number) => {
    const res = await kunciBaris(orderId, r.item_id, qty);
    if (!res.ok || res.qtyFisik === undefined) { setPesan(res.pesan ?? "Gagal menyimpan."); return; }
    const confirmedQty = res.qtyFisik;
    setKunci((m) => ({ ...m, [r.item_id]: confirmedQty }));
    if (confirmedQty === qty && !dikunciOleh[r.item_id]) setKunciSaya((m) => ({ ...m, [r.item_id]: true }));
    setIsian((m) => { const next = { ...m }; delete next[r.item_id]; return next; });
    setPesan(confirmedQty !== qty ? "Hitungan sebelumnya tetap tersimpan. Tekan Buka untuk mengubah, lalu hitung ulang." : null);
  };

  const kunciSatu = (r: BarisHitung) => {
    const nilai = isian[r.item_id];
    if (nilai === undefined || nilai.trim() === "") {
      setPesan(`Isi dulu hitungan ${r.name}.`);
      return;
    }
    const qty = Number(nilai);
    if (!Number.isFinite(qty) || qty < 0) {
      setPesan("Isi jumlah fisik yang valid, minimal nol.");
      return;
    }
    start(async () => {
      if (diperiksa[r.item_id] !== qty) {
        const cek = await periksaJumlahTakWajar(orderId, [{ itemId: r.item_id, qty }]);
        if (!cek.ok) { setPesan(cek.pesan); return; }
        if (cek.janggal.includes(r.item_id)) {
          setKonfirmasi({
            butir: butirDari([r.item_id], { [r.item_id]: qty }), fokusId: r.item_id,
            lanjut: () => {
              setDiperiksa((m) => ({ ...m, [r.item_id]: qty }));
              start(async () => { await kunciSekarang(r, qty); });
            },
          });
          return;
        }
        setDiperiksa((m) => ({ ...m, [r.item_id]: qty }));
      }
      await kunciSekarang(r, qty);
    });
  };

  const bukaSatu = (r: BarisHitung) => {
    // Wajib petugas menyala: alasan Buka wajib (minimal 3 huruf) dan dicatat di jejak. Mati: tidak ada pertanyaan tambahan (jejak tetap mencatat siapa dan kapan).
    let alasan: string | undefined;
    if (wajibPetugas) {
      const jawab = typeof window !== "undefined" ? window.prompt(`Alasan membuka kunci ${r.name} (minimal 3 huruf):`) : null;
      if (jawab === null) return;
      if (jawab.trim().length < 3) { setPesan("Buka kunci dibatalkan: SO ini mewajibkan alasan (minimal 3 huruf)."); return; }
      alasan = jawab.trim();
    }
    start(async () => {
      const res = await bukaKunci(orderId, r.item_id, alasan);
      if (!res.ok) { setPesan(res.pesan ?? "Gagal membuka kunci."); return; }
      setKunciSaya((m) => { const next = { ...m }; delete next[r.item_id]; return next; });
      setKunci((m) => { const next = { ...m }; delete next[r.item_id]; return next; });
      setIsian((m) => ({ ...m, [r.item_id]: String(kunci[r.item_id] ?? "") }));
      // Foto stok sistem TIDAK berubah oleh Buka + kunci ulang (dijaga database: foto kunci PERTAMA). Hitungan = jumlah di rak
      // PADA SAAT dikunci pertama; penjualan/barang masuk sesudahnya dihitung otomatis (insiden Meo Pouch Adult OPO.00013).
      setPesan(`Hitung ulang ${r.name}: foto stok sistem tidak berubah dan penjualan atau barang masuk sejak dikunci sudah dihitung otomatis, jadi jangan mengubah hitungan hanya karena barangnya laku. Isi jumlah yang ada di rak PADA SAAT barang ini pertama dikunci (isi rak sekarang + yang sudah terjual sejak itu).`);
    });
  };

  const muatUlang = () => start(async () => {
    await muatUlangStok(orderId);
    router.refresh();
    setPesan("Daftar & stok sistem dimuat ulang. Hitungan yang sudah dikunci tidak berubah.");
  });

  // Yang dikirim ke server: hitungan terkunci + yang masih diketik tapi belum dikunci.
  // Barang yang tidak dihitung sama sekali tidak ikut — stoknya tidak boleh dinolkan.
  const dikirim: Record<string, number> = { ...kunci };
  for (const r of rows) {
    if (kunci[r.item_id] !== undefined) continue;
    const v = isian[r.item_id];
    if (v !== undefined && v.trim() !== "") dikirim[r.item_id] = Math.max(0, Number(v) || 0);
  }
  const dikirimJson = JSON.stringify(dikirim);
  const dikirimTerbaru = useRef(dikirimJson);
  useEffect(() => { dikirimTerbaru.current = dikirimJson; }, [dikirimJson]);

  const ringkasanTerbaru = useRef<RingkasanSimpan>({ dihitung: 0, kurang: null, lebih: null });
  useEffect(() => {
    ringkasanTerbaru.current = { dihitung: Object.keys(dikirim).length, kurang: langsung ? langsung.total.jumlahKurang : null, lebih: langsung ? langsung.total.jumlahLebih : null };
  });

  // "Simpan semua": periksa dulu hitungan yang belum diperiksa (termasuk yang terkunci sebelum fitur ini ada).
  // Server yang menilai (stok sistem tidak dikirim ke layar). Ada yang janggal -> satu dialog untuk semuanya.
  // Sesudah itu SELALU ada dialog konfirmasi "Simpan hasil SO?"; hanya "Ya, simpan" yang mengirim form.
  // Submit apa pun tanpa izin tidak pernah mengirim: tanpa pengirim (requestSubmit() polos / skrip) ditolak, pengirim selain tombol Simpan ditolak,
  // dan dari tombol Simpan paling banyak membuka pemeriksaan + dialog (Enter di isian sudah dibatalkan oleh jagaEnterForm).
  const sebelumSimpan = (e: FormEvent<HTMLFormElement>) => {
    if (tertutup) { e.preventDefault(); izinKirim.current = false; setPesan(PESAN_PARTIAL_TOMBOL); return; }
    if (izinKirim.current) { izinKirim.current = false; return; }
    e.preventDefault();
    // Browser modern: harus SubmitEvent dengan pengirim = tombol Simpan (requestSubmit() polos, submit hasil skrip, atau tombol lain ditolak).
    // Browser lama tanpa SubmitEvent (Safari < 15.4): tidak bisa membedakan; paling banyak membuka dialog, tidak pernah menyimpan langsung.
    if (typeof SubmitEvent !== "undefined" && !(e.nativeEvent instanceof SubmitEvent && e.nativeEvent.submitter === tombolSimpan.current)) return;
    if (pending || konfirmasi || akhir) return;
    const form = e.currentTarget;
    const snapshot = dikirimJson;
    const kirimSekarang = () => {
      if (dikirimTerbaru.current !== snapshot) { setPesan("Isian berubah setelah dialog dibuka. Tekan Simpan sekali lagi."); return; }
      izinKirim.current = true;
      try { form.requestSubmit(); } finally { izinKirim.current = false; }
    };
    const mintaKonfirmasiAkhir = () => setAkhir({ ringkasan: ringkasanTerbaru.current, kirim: kirimSekarang });
    const baris = Object.entries(dikirim).filter(([id, qty]) => diperiksa[id] !== qty).map(([itemId, qty]) => ({ itemId, qty }));
    if (baris.length === 0) { mintaKonfirmasiAkhir(); return; }
    start(async () => {
      const cek = await periksaJumlahTakWajar(orderId, baris);
      if (!cek.ok) { setPesan(cek.pesan); return; }
      if (dikirimTerbaru.current !== snapshot) { setPesan("Isian berubah saat diperiksa. Tekan Simpan semua sekali lagi."); return; }
      const tandai = () => setDiperiksa((m) => ({ ...m, ...Object.fromEntries(baris.map((b) => [b.itemId, b.qty])) }));
      if (cek.janggal.length === 0) { tandai(); mintaKonfirmasiAkhir(); return; }
      setKonfirmasi({
        butir: butirDari(cek.janggal, dikirim), fokusId: cek.janggal[0],
        lanjut: () => { tandai(); mintaKonfirmasiAkhir(); },
      });
    });
  };

  return (
    <PreservedForm action={modeLaporan ? simpanLaporan : simpanHasil} onSubmit={sebelumSimpan} onKeyDownCapture={jagaEnterForm}>
      <LocalTransactionDraft scope={`opname-count:${orderId}`} state={{snapshot:{isian,cari,kategori,urut,sisaSaja},restore:s=>{if(!draftRecord(s.isian,draftString)||!Object.keys(s.isian).every(id=>rows.some(r=>r.item_id===id))||typeof s.cari!=="string"||typeof s.kategori!=="string"||!["nama","kategori","harga"].includes(String(s.urut))||typeof s.sisaSaja!=="boolean")return false;setIsian(Object.fromEntries(Object.entries(s.isian).filter(([id])=>terkunci[id]===undefined)));setCari(s.cari);setKategori(s.kategori);setUrut(s.urut as Urut);setSisaSaja(s.sisaSaja);return true;},reset:()=>setIsian({})}}/>
      <input type="hidden" name="order_id" value={orderId} />
      <input type="hidden" name="kembali" value={kembali} />
      <input type="hidden" name="fisik" value={JSON.stringify(dikirim)} />

      <div className="crm-sec">
        <SecHeader
          num="02"
          title="HITUNG FISIK"
          desc={`${rows.length} barang dalam daftar hitung. Isi jumlah yang ada di rak saat itu lalu tekan Kunci — angka yang dikunci langsung tersimpan.`}
        />

        {pesan && (
          <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
            <i className="ti ti-info-circle" /> {pesan}
          </div>
        )}

        <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
          <input className="fi" placeholder="Cari kode / nama barang..." value={cari} enterKeyHint="search"
            onChange={(e) => setCari(e.target.value)} style={{ flex: 1, minWidth: 170 }} />
          <select className="fi" value={kategori} onChange={(e) => setKategori(e.target.value)} style={{ width: 145 }}>
            <option value="">Semua kategori</option>
            {daftarKategori.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <select className="fi" value={urut} onChange={(e) => setUrut(e.target.value as Urut)} style={{ width: 135 }}>
            <option value="nama">Urut nama</option>
            <option value="kategori">Urut kategori</option>
            <option value="harga">Harga jual tertinggi</option>
          </select>
          <button type="button" className="btn-def" onClick={() => setSisaSaja((v) => !v)}
            style={{ padding: "5px 10px", fontSize: 10.5, borderColor: sisaSaja ? "var(--posb)" : undefined }}>
            <i className="ti ti-filter" /> {sisaSaja ? "Tampilkan semua" : "Sisa yang belum"}
          </button>
          <button type="button" className="btn-def" onClick={muatUlang} disabled={pending}
            style={{ padding: "5px 10px", fontSize: 10.5 }}>
            <i className="ti ti-refresh" /> Muat ulang stok sistem
          </button>
        </div>

        <div data-awas-satuan style={{ fontSize: 11.5, marginBottom: 8, background: "#eff6ff", border: ".5px solid #93c5fd", color: "#1e3a8a", borderRadius: 8, padding: "6px 10px" }}>
          <i className="ti ti-ruler-measure" /> <strong>Lihat SATUAN di samping kolom isian.</strong> Isi jumlah dalam satuan itu —
          misalnya barang bersatuan <strong>1L</strong>: satu botol 1 liter ditulis <strong>1</strong>, bukan 1000.
        </div>

        {modeLaporan && (
          <div className="p2ban" role="note" data-mode-laporan style={{ background: "#eff6ff", border: ".5px solid #93c5fd", color: "#1e3a8a" }}>
            <i className="ti ti-report" /> <strong>{KETERANGAN_LAPORAN}</strong> Hitungan yang sudah dikunci tersimpan; tekan Simpan laporan setelah selesai menghitung.
          </div>
        )}
        {tertutup && (
          <div className="p2ban" role="note" data-partial-laporan style={{ background: "#eff6ff", border: ".5px solid #93c5fd", color: "#1e3a8a" }}>
            <i className="ti ti-report" /> <strong>{PESAN_PARTIAL_TOMBOL}</strong> {PETUNJUK_PARTIAL_HITUNG}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, marginBottom: 8, fontSize: 10.5, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 700, color: "#15803d" }}>{jumlahKunci} terkunci</span>
          <span style={{ color: "#b45309" }}>{jumlahIsi} terisi belum dikunci{tertutup && jumlahIsi > 0 ? " — Tekan Kunci agar tersimpan" : ""}</span>
          <span style={{ color: belum ? "#b91c1c" : "var(--tm)" }}>{belum} belum dihitung</span>
        </div>

        {langsung ? (
          <HitungTabelLangsung tampil={tampil} kunci={kunci} isian={isian} setIsian={setIsian} pending={pending} onKunci={kunciSatu} onBuka={bukaSatu} langsung={langsung} orderId={orderId} infoBarang={(id, terkunciBaris) => (
          <>
            {infoBarang?.(id, terkunciBaris)}
            {terkunciBaris && (kunciSaya[id] || dikunciOleh[id]) && (
              <div data-dikunci-oleh style={{ fontSize: 9.5, color: "var(--tm)", marginTop: 1 }}>Dikunci oleh {kunciSaya[id] ? "kamu" : dikunciOleh[id]}</div>
            )}
          </>
        )} />
        ) : (
        <div style={{ overflowX: "auto", maxHeight: 460, overflowY: "auto" }}>
          <table className="tbl" style={{ minWidth: 720 }}>
            <thead>
              <tr>
                <th>Kode #</th>
                <th>Nama Barang</th>
                <th>Kategori</th>
                <th style={{ textAlign: "right" }}>Harga jual</th>
                <th style={{ textAlign: "right" }}>Jumlah fisik &amp; satuan</th>
                <th style={{ width: 108 }}>Kunci</th>
              </tr>
            </thead>
            <tbody>
              {tampil.map((r, urutBaris) => {
                const locked = kunci[r.item_id] !== undefined;
                const unit = r.unit.trim();
                const kemasan = teksKemasan(unit, r.turunan);
                return (
                  <tr key={r.item_id} style={locked ? { background: "#f0fdf4" } : undefined}>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.code}</td>
                    <td style={{ fontSize: 11.5 }}>
                      {r.name}
                      {kemasan && (
                        <div data-isi-kemasan style={{ fontSize: 10, color: "var(--tm)", marginTop: 1 }}>Isi kemasan: {kemasan}</div>
                      )}
                      {locked && (kunciSaya[r.item_id] || dikunciOleh[r.item_id]) && (
                        <div data-dikunci-oleh style={{ fontSize: 9.5, color: "var(--tm)", marginTop: 1 }}>Dikunci oleh {kunciSaya[r.item_id] ? "kamu" : dikunciOleh[r.item_id]}</div>
                      )}
                    </td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{r.kategori}</td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.sell_price)}</td>
                    <td style={{ textAlign: "right" }}>
                      {locked ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontSize: 15, fontWeight: 800, color: "#15803d" }}>{kunci[r.item_id]}</span>
                          <SatuanBesar unit={unit} />
                        </span>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 3 }}>
                          <PetunjukSatuan unit={unit} htmlFor={`fisik-${r.item_id}`} />
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <NumberInput className="fi" type="number" min={0} step="any" inputMode="decimal" enterKeyHint="next" data-hitung-fisik={String(urutBaris)}
                              id={`fisik-${r.item_id}`} placeholder="—"
                              aria-label={`Jumlah fisik ${r.name}${unit ? ` (${unit})` : ""}`}
                              value={isian[r.item_id] ?? ""}
                              onChange={(e) => setIsian((m) => ({ ...m, [r.item_id]: e.target.value }))}
                              style={{ width: 110, textAlign: "right", fontSize: 15, fontWeight: 700 }} />
                            <SatuanBesar unit={unit} />
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      {locked ? (
                        // Warna sengaja beda jauh dari tombol Kunci — buka kunci itu
                        // tindakan mundur, tidak boleh kepencet karena refleks.
                        <button type="button" onClick={() => bukaSatu(r)} disabled={pending}
                          style={{
                            fontSize: 10, padding: "4px 8px", borderRadius: 6, cursor: "pointer",
                            border: "1.5px solid #f59e0b", background: "#fff", color: "#b45309", fontWeight: 600,
                          }}>
                          <i className="ti ti-lock-open" /> Buka
                        </button>
                      ) : (
                        <button type="button" onClick={() => kunciSatu(r)} disabled={pending}
                          style={{
                            fontSize: 10, padding: "4px 10px", borderRadius: 6, cursor: "pointer",
                            border: "1.5px solid #15803d", background: "#15803d", color: "#fff", fontWeight: 600,
                          }}>
                          <i className="ti ti-lock" /> Kunci
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {tampil.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                    {rows.length === 0 ? "Tidak ada barang dalam daftar hitung ini." : "Tidak ada barang cocok saringan."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, flexWrap: "wrap", gap: 8 }}>
          <div className="fg" style={{ margin: 0, display: "flex", gap: 6, alignItems: "center" }}>
            <label className="flab" style={{ margin: 0 }}>Tanggal hasil</label>
            <input className="fi" type="date" name="tanggal" defaultValue={hariIniWIB()} style={{ width: 150 }} />
          </div>
          <button ref={tombolSimpan} type="submit" className="btn-acc" disabled={tertutup || pending || Object.keys(dikirim).length === 0}
            aria-disabled={tertutup ? "true" : undefined} title={tertutup ? PESAN_PARTIAL_TOMBOL : undefined}>
            <i className="ti ti-clipboard-check" /> {modeLaporan ? LABEL_SIMPAN_LAPORAN : "Simpan semua & sesuaikan stok"}
          </button>
        </div>
        {modeLaporan ? (
          <div data-mode-laporan-ket style={{ fontSize: 10.5, color: "#1e3a8a", marginTop: 6 }}>
            Laporan memuat hitungan fisik, selisih terhadap foto stok saat dikunci pertama, barang yang laku atau masuk sejak itu, dan penanda barang yang perlu dicek. Stok dan jurnal tidak berubah. Setelah disimpan, hanya Owner yang dapat mengubah atau membatalkan laporan.
          </div>
        ) : tertutup ? (
          <div data-partial-laporan-ket style={{ fontSize: 10.5, color: "#1e3a8a", marginTop: 6 }}>
            {PESAN_PARTIAL_TOMBOL} Hitungan yang sudah dikunci tetap tersimpan; barang yang hanya diisi tanpa ditekan Kunci belum tersimpan.
          </div>
        ) : (
        <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 6 }}>
          Barang yang tidak dihitung dilewat — stoknya tidak diubah. Barang yang laku atau masuk sesudah dikunci otomatis diperhitungkan: jangan mengubah hitungan hanya karena ada penjualan. Kunci tiap barang tepat sesudah dihitung; barang yang belum dikunci dan stoknya sudah bergerak sejak opname dimulai tidak bisa disimpan. Laporan selisih keluar setelah disimpan.
        </div>
        )}
      </div>
      {akhir && (
        <KonfirmasiSimpanSO
          teks={teksKonfirmasiSimpan(modeLaporan, akhir.ringkasan)}
          onBatal={() => setAkhir(null)}
          onYa={() => { const kirim = akhir.kirim; setAkhir(null); kirim(); }}
        />
      )}
      {konfirmasi && (
        <KonfirmasiJumlah
          butir={konfirmasi.butir}
          onBatal={() => { const id = konfirmasi.fokusId; setKonfirmasi(null); fokusInput(id); }}
          onYa={() => { const lanjut = konfirmasi.lanjut; setKonfirmasi(null); lanjut(); }}
        />
      )}
    </PreservedForm>
  );
}
