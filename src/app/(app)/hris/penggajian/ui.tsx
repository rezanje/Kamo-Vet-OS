"use client";
// Bahan bangun layar payroll.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { NumberInput } from "@/components/NumberInput";
import type { Hasil } from "./slip-actions";

export const rp = (n: number) => `Rp ${Math.round(Number(n) || 0).toLocaleString("id-ID")}`;
export const tgl = (t: string) => new Date(`${t}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** Jalankan aksi server, tampilkan hasilnya, segarkan data. `sibuk` mengunci tombol supaya tidak dobel. */
export function useAksi() {
  const router = useRouter();
  const [hasil, setHasil] = useState<Hasil | null>(null);
  const [sibuk, mulai] = useTransition();
  useEffect(() => { if (!hasil?.ok) return; const t = setTimeout(() => setHasil(null), 6000); return () => clearTimeout(t); }, [hasil]);
  const jalan = useCallback((f: () => Promise<Hasil>, saatBeres?: (h: Hasil) => void) => { setHasil(null); mulai(async () => {
    let h: Hasil;
    try { h = await f(); } catch (e) {
      // redirect() dari server (sesi habis/hak berubah) harus diteruskan ke Next.
      if (typeof (e as { digest?: unknown })?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_")) throw e;
      h = { ok: false, pesan: "Koneksi terputus. Cek internet lalu coba lagi" };
    }
    setHasil(h.pesan ? h : null);
    if (h.ok) { saatBeres?.(h); router.refresh(); }
  }); }, [router]);
  const toast = hasil && (
    <div className={`gh-pesan gh-toast ${hasil.ok ? "g" : "m"}`} role={hasil.ok ? "status" : "alert"}>
      <i className={`ti ${hasil.ok ? "ti-circle-check" : "ti-alert-circle"}`} /> <span>{hasil.pesan}</span>
      <button type="button" className="gh-ikon" style={{ margin: "-4px -6px -4px auto" }} aria-label="Tutup pesan" onClick={() => setHasil(null)}><i className="ti ti-x" style={{ margin: 0 }} /></button>
    </div>
  );
  return { jalan, sibuk, toast, setHasil };
}

export function Modal({ judul, kecil, ikon = "ti-plus", lebar, tutup, kaki, children }: { judul: string; kecil?: string; ikon?: string; lebar?: boolean; tutup: () => void; kaki: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), id = useId(), tutupRef = useRef(tutup);
  useEffect(() => { tutupRef.current = tutup; });
  useEffect(() => {
    const asal = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
    const tekan = (e: KeyboardEvent) => {
      if (e.key === "Escape") tutupRef.current();
      if (e.key !== "Tab" || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href]")].filter((x) => !x.hasAttribute("disabled") && x.offsetParent !== null);
      const ujung = e.shiftKey ? f[0] : f.at(-1);
      if (document.activeElement === ujung) { e.preventDefault(); (e.shiftKey ? f.at(-1) : f[0])?.focus(); }
    };
    document.addEventListener("keydown", tekan);
    return () => { document.removeEventListener("keydown", tekan); asal?.focus(); };
  }, []);
  return (
    <div className="gh-latar" onMouseDown={(e) => { if (e.target === e.currentTarget) tutup(); }}>
      <div ref={ref} className={`gh-modal${lebar ? " lebar" : ""}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <header><span className="kotak"><i className={`ti ${ikon}`} /></span><div>{kecil && <small>{kecil}</small>}<h2 id={id}>{judul}</h2></div>
          <button type="button" className="gh-ikon" aria-label="Tutup" onClick={tutup}><i className="ti ti-x" /></button></header>
        <div className="isi">{children}</div>
        <footer>{kaki}</footer>
      </div>
    </div>
  );
}

export function Isi({ label, wajib, bantu, children }: { label: string; wajib?: boolean; bantu?: ReactNode; children: ReactNode }) {
  return <label className="gh-isi"><span className="gh-label">{label}{wajib && <em> *</em>}</span>{children}{bantu && <span className="gh-bantu">{bantu}</span>}</label>;
}
export function Grup({ label, wajib, bantu, children }: { label: string; wajib?: boolean; bantu?: ReactNode; children: ReactNode }) {
  return <div className="gh-isi" role="group" aria-label={label}><span className="gh-label">{label}{wajib && <em> *</em>}</span>{children}{bantu && <span className="gh-bantu">{bantu}</span>}</div>;
}
export function Segmen<T extends string | number | boolean>({ label, nilai, opsi, ubah, mati }: { label: string; nilai: T; opsi: readonly (readonly [T, string])[]; ubah: (v: T) => void; mati?: boolean }) {
  return <div className="gh-seg" role="radiogroup" aria-label={label}>{opsi.map(([v, t]) => <button key={String(v)} type="button" role="radio" aria-checked={v === nilai} disabled={mati} onClick={() => ubah(v)}>{t}</button>)}</div>;
}
export const YA_TIDAK = [[true, "Ya"], [false, "Tidak"]] as const;
export function Saklar({ label, ket, nilai, ubah }: { label: string; ket?: ReactNode; nilai: boolean; ubah: (v: boolean) => void }) {
  return <div className="gh-opsi"><div><b>{label}</b>{ket && <span>{ket}</span>}</div><button type="button" role="switch" className="gh-saklar" aria-checked={nilai} aria-label={label} onClick={() => ubah(!nilai)} /></div>;
}
/** Angka dengan pemisah ribuan. Kosong = null. */
export function Angka({ nilai, ubah, lebar, label, mati, min = 0, placeholder, kecil }: { nilai: number | null; ubah: (n: number | null) => void; lebar?: number; label?: string; mati?: boolean; min?: number; placeholder?: string; kecil?: boolean }) {
  const [teks, setTeks] = useState(nilai === null ? "" : String(nilai)), [dari, setDari] = useState(nilai);
  if (dari !== nilai) { setDari(nilai); if ((teks === "" ? null : Number(teks)) !== nilai) setTeks(nilai === null ? "" : String(nilai)); }
  return <NumberInput className={`gh-in${kecil ? " kecil" : ""}`} type="number" step="any" min={min} inputMode="decimal" aria-label={label} disabled={mati} placeholder={placeholder} value={teks} style={{ width: lebar ?? "100%" }}
    onChange={(e) => { const t = e.target.value, n = t === "" ? null : Number(t); setTeks(t); if (n === null || Number.isFinite(n)) { setDari(n); ubah(n); } }} />;
}
export function Menu({ label, ikon, children }: { label: string; ikon: string; children: ReactNode }) {
  const [buka, setBuka] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!buka) return;
    const luar = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setBuka(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setBuka(false); };
    document.addEventListener("mousedown", luar); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", luar); document.removeEventListener("keydown", esc); };
  }, [buka]);
  return <div className="gh-menu" ref={ref}><button type="button" className="gh-btn" aria-expanded={buka} onClick={() => setBuka(!buka)}><i className={`ti ${ikon}`} /> {label} <i className="ti ti-chevron-down" /></button>{buka && <div onClick={() => setBuka(false)}>{children}</div>}</div>;
}

export function Radio<T extends string>({ label, nilai, opsi, ubah }: { label: string; nilai: T; opsi: readonly (readonly [T, string, ReactNode?, boolean?])[]; ubah: (v: T) => void }) {
  const nama = useId();
  return <div role="radiogroup" aria-label={label}>{opsi.map(([v, judul, ket, mati]) => (
    <label key={v} className={`gh-radio${mati ? " mati" : ""}`}><input type="radio" name={nama} checked={v === nilai} disabled={mati} onChange={() => ubah(v)} /><span>{ket ? <><b>{judul}</b><span>{ket}</span></> : judul}</span></label>
  ))}</div>;
}
export const Tanya = ({ teks }: { teks: string }) => <i className="ti ti-help-circle gh-tanya" role="img" aria-label={teks} title={teks} />;
export const Kosong = ({ children, ikon = "ti-inbox" }: { children: ReactNode; ikon?: string }) => <div className="gh-kosong"><i className={`ti ${ikon}`} />{children}</div>;
