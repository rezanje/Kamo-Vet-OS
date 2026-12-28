"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { PANEL_TUR, bisaDitekan, cocokSasaran, pilihSasaran } from "@/lib/tur-sasaran";
import { tulisTur, type TurAktif } from "@/lib/tur-store";

type Kotak = { top: number; left: number; width: number; height: number };

const JARAK = 6;    // ruang antara tombol dan garis sorotan
const TEPI = 12;    // jarak kartu dari tepi layar

// Formulir yang terakhir dikerjakan: langkah "Simpan" berikutnya menyorot tombol di baris yang sama.
let formulir: Element | null = null;

const sama = (a: Kotak | null, b: Kotak | null) =>
  a === b || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);

function ukur(el: Element | null): Kotak | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { top: r.top - JARAK, left: r.left - JARAK, width: r.width + JARAK * 2, height: r.height + JARAK * 2 };
}

/** Satu langkah walkthrough. Induk memasang ulang komponen ini tiap langkah (key), jadi state di sini selalu milik satu langkah. */
export function TurFitur({ tur, onPaham }: { tur: TurAktif; onPaham: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const langkah = tur.langkah[tur.ke];
  const selesai = !langkah;
  const diHalaman = selesai || !langkah.halaman || langkah.halaman === pathname;
  const sasaran = !selesai && diHalaman ? langkah.sasaran : "";

  const [kotak, setKotak] = useState<Kotak | null>(null);
  // Yang disorot tombol: menekannya sudah memajukan langkah, jadi pintasan di kartu cukup "Lewati" supaya "Simpan" tidak terlangkahi.
  const [tombol, setTombol] = useState(false);
  const [mencari, setMencari] = useState(true);
  const kartu = useRef<HTMLDivElement>(null);
  const formDitekan = useRef<Element | null>(null);
  const [posisi, setPosisi] = useState<{ top: number; left: number } | null>(null);

  const pindah = (ke: number, bukaHalaman: boolean) => {
    tulisTur({ ...tur, ke });
    const tujuan = tur.langkah[ke]?.halaman;
    if (bukaHalaman && tujuan && tujuan !== pathname) router.push(tujuan);
  };

  // Ikuti posisi tombolnya: halaman bisa masih memuat, digulir, atau berubah tinggi. Murni di browser, tidak memanggil server.
  useEffect(() => {
    if (tur.ke === 0) formulir = null;
    if (!sasaran) return;
    let disorot: Element | null = null;
    const cek = () => {
      const el = pilihSasaran(cocokSasaran(sasaran), formulir);
      if (el && el !== disorot) el.scrollIntoView({ block: "center", behavior: "smooth" });
      disorot = el;
      setTombol(!!el && bisaDitekan(el));
      setKotak((lama) => { const baru = ukur(el); return sama(lama, baru) ? lama : baru; });
    };
    const geser = () => setKotak((lama) => { const baru = ukur(disorot?.isConnected ? disorot : null); return sama(lama, baru) ? lama : baru; });
    const awal = setTimeout(cek, 0);
    const ulang = setInterval(cek, 300);
    const menyerah = setTimeout(() => setMencari(false), 4000);
    window.addEventListener("scroll", geser, true);
    window.addEventListener("resize", geser);
    return () => {
      clearTimeout(awal); clearInterval(ulang); clearTimeout(menyerah);
      window.removeEventListener("scroll", geser, true); window.removeEventListener("resize", geser);
      formulir = formDitekan.current ?? disorot?.closest("form") ?? formulir;
    };
  }, [sasaran, tur.ke]);

  // Menekan tombol yang dimaksud (di baris mana pun) langsung maju. Kolom isian menunggu "Lanjut".
  // Halaman berikutnya tidak dibuka paksa di sini: tombolnya mungkin sedang menyimpan.
  useEffect(() => {
    if (!sasaran) return;
    const klik = (e: MouseEvent) => {
      const ditekan = e.target instanceof Element ? e.target : null;
      const el = cocokSasaran(sasaran).find((x) => bisaDitekan(x) && x.contains(ditekan));
      if (!el) return;
      formDitekan.current = el.closest("form");
      // Setelah tombolnya selesai bekerja, baru maju.
      setTimeout(() => tulisTur({ ...tur, ke: tur.ke + 1 }), 0);
    };
    document.addEventListener("click", klik, true);
    return () => document.removeEventListener("click", klik, true);
  }, [sasaran, tur]);

  useEffect(() => {
    const tutup = (e: KeyboardEvent) => { if (e.key === "Escape") tulisTur(null); };
    document.addEventListener("keydown", tutup);
    return () => document.removeEventListener("keydown", tutup);
  }, []);

  // Kartu di samping tombol, bukan di bawahnya: baris lain di kolom yang sama harus tetap bisa ditekan.
  // Layar sempit atau sasaran lebar: menempel di bawah layar, atau di atas kalau bawahnya menutupi sasaran.
  useLayoutEffect(() => {
    const el = kartu.current;
    if (!el) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const { innerWidth: lebar, innerHeight: tinggi } = window;
    const bawah = tinggi - h - TEPI;
    let top = bawah, left = (lebar - w) / 2;
    if (kotak) {
      const kiri = kotak.left - w - TEPI, kanan = kotak.left + kotak.width + TEPI;
      if (kiri >= TEPI || kanan + w + TEPI <= lebar) {
        left = kiri >= TEPI ? kiri : kanan;
        top = Math.max(TEPI, Math.min(kotak.top, bawah));
      } else if (kotak.top + kotak.height > bawah && kotak.top >= h + TEPI) top = TEPI;
    } else if (selesai) top = (tinggi - h) / 2;
    // Ukuran kartu baru diketahui setelah terpasang.
    setPosisi((lama) => (lama && lama.top === top && lama.left === left ? lama : { top, left }));
  }, [kotak, selesai, mencari, diHalaman]);

  const total = tur.langkah.length;
  const hilang = !!sasaran && !kotak && !mencari;

  return createPortal(
    <div {...{ [PANEL_TUR]: "" }} className="no-print">
      {kotak
        ? <div className="tur-sorot" style={kotak} aria-hidden />
        : (selesai || (diHalaman && !sasaran)) && <div className="tur-gelap" aria-hidden />}
      <div ref={kartu} className="tur-kartu" role="dialog" aria-label={`Cara pakai: ${tur.judul}`} style={posisi ?? { top: 0, left: 0, visibility: "hidden" }}>
        <div className="tur-kepala">
          <span>{selesai ? "Selesai" : `Langkah ${tur.ke + 1} dari ${total}`}{tur.coba ? " (percobaan)" : ""}</span>
          <button type="button" aria-label="Tutup panduan" onClick={() => tulisTur(null)}>&times;</button>
        </div>
        <p aria-live="polite">
          {selesai ? <>Itu semua langkahnya untuk <b>{tur.judul}</b>.</>
            : diHalaman ? langkah.keterangan
            : "Langkah ini ada di halaman lain. Kalau kerjaanmu di sini sudah tersimpan, tekan Buka halamannya."}
        </p>
        {hilang && <p className="tur-catatan" role="status">Tombol &ldquo;{langkah.sasaran.split("|")[0].trim()}&rdquo; belum kelihatan di layar. Coba gulir halaman, atau balik ke langkah sebelumnya.</p>}
        <div className="tur-aksi">
          {tur.ke > 0 && <button type="button" className="btn-def" onClick={() => (selesai ? pindah(0, true) : pindah(tur.ke - 1, true))}>{selesai ? "Ulangi" : "Kembali"}</button>}
          {selesai ? <button type="button" className="btn-acc" onClick={onPaham}>{tur.coba ? "Tutup" : "Udah paham"}</button>
            : diHalaman ? <button type="button" className={tombol ? "btn-def" : "btn-acc"} onClick={() => pindah(tur.ke + 1, true)}>{tombol ? "Lewati" : "Lanjut"}</button>
            : <button type="button" className="btn-acc" onClick={() => router.push(langkah.halaman)}>Buka halamannya</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
