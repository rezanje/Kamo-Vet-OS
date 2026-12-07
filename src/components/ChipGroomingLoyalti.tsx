"use client";

import { useEffect, useRef, useState } from "react";
import type { ChipLoyalti } from "@/lib/grooming-loyalti";

// Chip Grooming Loyalti (kasir / POS / klinik / kartu pelanggan). Andri 7 Des 2026: "terlalu banyak tulisan, bukan alert yang tebal, kurang firm".
//  (A) DAPAT GRATIS = spanduk hijau penuh: 'GRATIS GROOMING' + kode besar monospace + SATU tombol (PAKAI mengisi kolom kode bila layar menyediakan onPakai; selain itu SALIN).
//  (B) MAU DAPAT    = strip kuning satu baris 'Grooming ke-4 \u2022 2 lagi GRATIS' + titik stempel (terisi / kosong; titik terakhir = bintang hadiah).
//  (C) kode sudah terisi dan potongan terhitung = satu baris sukses. Hanya bila layar memberi `potongan` dari mesin yang sama dengan total tagihan.
// Tombol SELALU type="button": komponen ini tidak pernah mengirim form (lihat kamo-enter-submit-form-guard). Tidak menyentuh logika bayar: onPakai hanya mengisi kolom kode yang sudah ada,
// validasi/potongan tetap lewat jalur kode voucher lama dan database.
const HIJAU = "#166534", HIJAU_TERANG = "#dcfce7", HIJAU_TUA = "#14532d", KUNING = "#fbbf24", COKLAT = "#451a03", COKLAT_GARIS = "#b45309";

const rp = (n: number) => "Rp" + Math.round(n).toLocaleString("id-ID");
const samaKode = (a: string | undefined, b: string) => !!a && a.trim().toUpperCase() === b.toUpperCase();

async function salinTeks(t: string): Promise<boolean> {
  try { if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) { await navigator.clipboard.writeText(t); return true; } } catch { /* coba cara lama */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = t; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = typeof document.execCommand === "function" && document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

/** Titik stempel: terisi (bulat penuh) / kosong (bulat berongga); titik terakhir = hadiah (bintang). Pembaca layar mendapat label teks. */
function TitikStempel({ stempel, ambang, ringkas, warna }: { stempel: number; ambang: number; ringkas: boolean; warna: string }) {
  const d = ringkas ? 9 : 12;
  return (
    <span data-testid="titik-grup" role="img" aria-label={`${Math.min(stempel, ambang)} dari ${ambang} stempel`} style={{ display: "inline-flex", alignItems: "center", gap: ringkas ? 3 : 4 }}>
      {Array.from({ length: ambang }, (_, i) => {
        const terisi = i < stempel;
        if (i === ambang - 1) {
          return <span key={i} data-testid="titik-stempel" data-terisi={terisi} data-hadiah="true" aria-hidden="true" style={{ fontSize: d + 4, lineHeight: 1, color: warna, fontWeight: 900 }}>{terisi ? "\u2605" : "\u2606"}</span>;
        }
        return <span key={i} data-testid="titik-stempel" data-terisi={terisi} aria-hidden="true" style={{ display: "inline-block", width: d, height: d, borderRadius: "50%", boxSizing: "border-box", border: `2px solid ${warna}`, background: terisi ? warna : "transparent" }} />;
      })}
    </span>
  );
}

export function ChipGroomingLoyalti({ chip, testId = "chip-grooming-loyalti", onPakai, kodeTerisi, potongan, ringkas = false, gratisDiterima = 0 }: {
  chip: ChipLoyalti; testId?: string;
  /** Kasir/POS: mengisi kolom 'Kode voucher / kampanye' dengan kode ini. Tanpa ini (klinik) tombolnya menyalin ke clipboard. */
  onPakai?: (kode: string) => void;
  /** Isi kolom kode saat ini (kasir/POS), untuk mengenali kode yang sudah terpasang. */
  kodeTerisi?: string;
  /** Potongan voucher loyalti yang SUDAH dihitung layar (0/undefined = jangan klaim terpasang). */
  potongan?: number;
  /** Versi padat untuk baris kartu pelanggan. */
  ringkas?: boolean; gratisDiterima?: number;
}) {
  const [tersalin, setTersalin] = useState<string | null>(null);
  const [gagal, setGagal] = useState<string | null>(null);
  const [aturan, setAturan] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!chip.tampil) return null;

  const diterima = ringkas && gratisDiterima > 0 ? <span style={{ fontSize: 10 }}>Gratis diterima: {gratisDiterima}</span> : null;

  // ---------- (B) MAU DAPAT ----------
  if (!chip.gratis) {
    return (
      <div data-testid={testId} data-keadaan="mau" role="status"
        style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "3px 10px", margin: ringkas ? "6px 0" : "8px 0", padding: ringkas ? "4px 8px" : "7px 11px", borderRadius: 8, background: KUNING, borderLeft: `5px solid ${COKLAT_GARIS}`, color: COKLAT, boxSizing: "border-box" }}>
        <b style={{ fontSize: ringkas ? 12 : 14, fontWeight: 800 }}><i className="ti ti-scissors" aria-hidden="true" /> {chip.judul}</b>
        <TitikStempel stempel={chip.stempel} ambang={chip.ambang} ringkas={ringkas} warna={COKLAT} />
        {chip.rincian ? <span style={{ marginLeft: "auto", fontSize: 10.5 }}>{chip.rincian}</span> : null}
        {diterima}
      </div>
    );
  }

  // ---------- (A) DAPAT GRATIS ----------
  const terpasang = !!kodeTerisi && chip.kode.some((k) => samaKode(kodeTerisi, k.kode));
  const klikTombol = async (kode: string) => {
    if (onPakai) { onPakai(kode); return; }
    const ok = await salinTeks(kode);
    setTersalin(ok ? kode : null); setGagal(ok ? null : kode);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setTersalin(null); setGagal(null); }, 2500);
  };
  const tombolStyle = { display: "inline-flex", alignItems: "center", gap: 5, border: 0, borderRadius: 8, background: "#fff", color: HIJAU, fontWeight: 800, cursor: "pointer", fontSize: ringkas ? 11 : 14, padding: ringkas ? "3px 9px" : "8px 14px", minHeight: ringkas ? 24 : 40 } as const;

  return (
    <div data-testid={testId} data-keadaan="gratis" data-terpasang={terpasang} role="status" title={ringkas ? chip.rincian : undefined}
      style={{ margin: ringkas ? "6px 0" : "8px 0", borderRadius: ringkas ? 8 : 12, background: HIJAU, color: "#fff", overflow: "hidden", boxSizing: "border-box", width: "100%", boxShadow: ringkas ? undefined : "0 3px 10px rgba(22,101,52,.35)" }}>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: ringkas ? "4px 8px" : "8px 12px", padding: ringkas ? "4px 8px" : "10px 12px" }}>
        {ringkas ? null : (
          <span aria-hidden="true" style={{ width: 46, height: 46, borderRadius: "50%", background: "#fff", color: HIJAU, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 28, flex: "none" }}><i className="ti ti-gift" /></span>
        )}
        <div style={{ flex: "1 1 160px", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: ringkas ? 12 : 21, fontWeight: 900, letterSpacing: ringkas ? 0 : ".4px", lineHeight: 1.15 }}>
            {ringkas ? <i className="ti ti-gift" aria-hidden="true" /> : null}
            <span>{chip.judul}</span>
            {ringkas ? null : (
              <button type="button" aria-label="Aturan kode" aria-expanded={aturan} onClick={() => setAturan((x) => !x)}
                style={{ border: "1.5px solid #fff", background: "transparent", color: "#fff", borderRadius: "50%", width: 24, height: 24, padding: 0, cursor: "pointer", fontSize: 14, lineHeight: 1, flex: "none" }}>
                <i className="ti ti-info-circle" aria-hidden="true" />
              </button>
            )}
          </div>
          {chip.kode.map((k) => {
            const ini = samaKode(kodeTerisi, k.kode);
            return (
              <div key={k.kode} style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px 8px", marginTop: ringkas ? 2 : 6 }}>
                <span data-testid="chip-kode" style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: ringkas ? 12 : 18, fontWeight: 800, letterSpacing: ringkas ? 0 : 1, background: "#fff", color: HIJAU_TUA, borderRadius: 6, padding: ringkas ? "1px 6px" : "3px 9px", userSelect: "all", wordBreak: "break-all" }}>{k.kode}</span>
                <span style={{ fontSize: ringkas ? 10 : 11, color: HIJAU_TERANG }}>s/d {k.sampai}</span>
                {ini && onPakai ? (
                  <span style={{ fontSize: ringkas ? 11 : 13, fontWeight: 800 }}><i className="ti ti-check" aria-hidden="true" /> TERISI</span>
                ) : (
                  <button type="button" onClick={() => { void klikTombol(k.kode); }} aria-label={onPakai ? `Pakai kode ${k.kode}` : `Salin kode ${k.kode}`} style={tombolStyle}>
                    <i className={`ti ${onPakai ? "ti-ticket" : "ti-copy"}`} aria-hidden="true" />
                    {onPakai ? "PAKAI" : tersalin === k.kode ? "TERSALIN \u2713" : "SALIN"}
                  </button>
                )}
                {gagal === k.kode ? <span style={{ fontSize: 11, color: HIJAU_TERANG }}>Gagal menyalin, tahan kode untuk menyalin</span> : null}
              </div>
            );
          })}
          {diterima}
        </div>
      </div>
      {aturan && !ringkas ? <div style={{ fontSize: 11.5, padding: "6px 12px", background: "rgba(0,0,0,.25)" }}>{chip.rincian}</div> : null}
      {terpasang && potongan && potongan > 0 ? (
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: ringkas ? "3px 8px" : "7px 12px", background: HIJAU_TERANG, color: HIJAU_TUA, fontSize: ringkas ? 11 : 13, fontWeight: 800 }}>
          <i className="ti ti-circle-check" aria-hidden="true" />
          <span data-testid="chip-terpasang">{`Gratis terpasang \u2013 potongan ${rp(potongan)}`}</span>
        </div>
      ) : null}
    </div>
  );
}
