"use client";
import { ActivityHistoryLink } from "@/components/ActivityHistoryLink";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { aturSembunyiPelanggan, detailPelanggan, ubahDataPelanggan, updateKategoriPelanggan, updateUlasanPelanggan, type DetailPelanggan } from "./actions";
import { UlasanBadge, type StatusUlasan } from "@/components/UlasanBadge";
import { SesuaikanPoinForm } from "./SesuaikanPoinForm";
import { GroomingLoyaltiBaris } from "./GroomingLoyaltiBaris";
import { BULAN_BAWAAN, PILIHAN_BULAN } from "@/lib/retensi-pelanggan";
import { periodeBawaan, type Periode, type TransaksiPeriode } from "@/lib/pelanggan-periode";

export type PetRow = {
  id: string; name: string; species: string | null; breed: string | null;
  gender: string | null; dob: string | null; weight: number | null;
  warna: string | null; sterilisasi: string | null; golongan_darah: string | null;
  status: string; created_at: string;
};
export type Purchase = { tgl: string; produk: string; qty: number; total: number; cabang: string; anabul: string };
export type Ledger = { tgl: string; desc: string; delta: number; saldo: number };
export type UnitStat = { petshopCount: number; petshopTotal: number; klinikCount: number; klinikTotal: number; onlineCount: number; onlineTotal: number };
export type CustomerRow = {
  id: string; name: string; phone: string; email: string | null;
  dob: string | null; address: string | null; tier: string | null;
  kategori: string; category_id: string | null;
  customer_categories: { nama: string; diskon_persen: number } | { nama: string; diskon_persen: number }[] | null;
  points: number; total_spending: number;
  catatan: string | null; pekerjaan: string | null; sumber_info: string | null;
  review_status_id: string | null; review_catatan: string | null; review_updated_at: string | null;
  customer_review_statuses: StatusUlasan | StatusUlasan[] | null;
  created_at: string; pets: PetRow[];
  /** Disembunyikan dari pemilih pelanggan transaksi baru (kosong bila migrasinya belum terpasang). */
  hidden_at?: string | null; hidden_reason?: string | null;
  purchases: Purchase[]; ledger: Ledger[]; stat: UnitStat | null;
};

// Golongan pelanggan sekarang datang dari master (customer_categories, migrasi 0066);
// customers.kategori (teks) tinggal jejak historis dan tidak dibaca lagi.
const namaGolongan = (c: CustomerRow) => {
  const k = Array.isArray(c.customer_categories) ? c.customer_categories[0] : c.customer_categories;
  return k?.nama ?? "—";
};

// Status ulasan terkini; null = pelanggan ini belum pernah dinilai.
const ulasan = (c: CustomerRow): StatusUlasan | null => {
  const u = Array.isArray(c.customer_review_statuses) ? c.customer_review_statuses[0] : c.customer_review_statuses;
  return u ?? null;
};

const fmt = (n: number) => n.toLocaleString("id-ID");
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }) : "—";
const pctStr = (n: number, total: number) =>
  total ? (Math.round((n / total) * 1000) / 10).toString().replace(".", ",") + "%" : "0%";

const PALETTE = ["#7c3aed", "#2563eb", "#d97757", "#16a34a", "#db2777", "#0891b2", "#ca8a04"];
function colorFor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
}
function usia(dob: string | null) {
  if (!dob) return "—";
  const d = new Date(dob), now = new Date();
  let m = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if (now.getDate() < d.getDate()) m--;
  if (m < 0) return "—";
  const y = Math.floor(m / 12), mm = m % 12;
  return y > 0 ? `${y} thn${mm ? ` ${mm} bln` : ""}` : `${mm} bln`;
}

const TIER_CFG: Record<string, { label: string; bg: string; bd: string; color: string; icon: string }> = {
  Bronze: { label: "Bronze", bg: "#fef3c7", bd: "#fde68a", color: "#92400e", icon: "ti-medal" },
  Silver: { label: "Silver", bg: "#f3f4f6", bd: "#e5e7eb", color: "#4b5563", icon: "ti-medal" },
  Gold: { label: "Gold", bg: "#fef9c3", bd: "#fef08a", color: "#713f12", icon: "ti-medal" },
  Platinum: { label: "Platinum", bg: "#ede9fe", bd: "#ddd6fe", color: "#5b21b6", icon: "ti-crown" },
};
const TIER_ORDER = ["Bronze", "Silver", "Gold", "Platinum"];

function TierBadge({ c }: { c: CustomerRow }) {
  const cfg = c.tier ? TIER_CFG[c.tier] : null;
  if (!cfg) return <span style={{ color: "var(--td)" }}>—</span>;
  return <span className="bge" style={{ background: cfg.bg, color: cfg.color }}>{cfg.label}</span>;
}
function KategoriBadge({ v }: { v: string }) {
  return <span className="bge" style={{ background: "#eff6ff", color: "#1d4ed8" }}>{v}</span>;
}

function SecHeader({ num, title, desc }: { num: string; title: string; desc: string }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 14, paddingBottom: 12, borderBottom: ".5px solid var(--bd)" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ width: 38, height: 38, background: "#16213e", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <span style={{ fontSize: 16, fontWeight: 800, color: "#fff", lineHeight: 1 }}>{num}</span>
        </div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--tx)", letterSpacing: ".01em" }}>{title}</div>
          <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>{desc}</div>
        </div>
      </div>
      <div style={{ flexShrink: 0, textAlign: "right" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/kamo-logo.png" alt="Kamo Group" width={96} height={45} style={{ display: "block", width: 96, height: "auto" }} />
      </div>
    </div>
  );
}

function Donut({ total, memberFrac, size = 110 }: { total: number; memberFrac: number; size?: number }) {
  const cx = size / 2, r = cx * 0.76, sw = r * 0.32, C = 2 * Math.PI * r;
  const m = C * memberFrac, nm = C * (1 - memberFrac);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ flexShrink: 0 }}>
      <g transform={`rotate(-90 ${cx} ${cx})`}>
        <circle cx={cx} cy={cx} r={r} fill="none" stroke="#f3f4f6" strokeWidth={sw} />
        <circle cx={cx} cy={cx} r={r} fill="none" stroke="#9ca3af" strokeWidth={sw} strokeDasharray={`${nm} ${m}`} strokeDashoffset={-m} />
        <circle cx={cx} cy={cx} r={r} fill="none" stroke="#16213e" strokeWidth={sw} strokeDasharray={`${m} ${nm}`} />
      </g>
      <text x={cx} y={cx - 3} textAnchor="middle" fontSize={size * 0.2} fontWeight={700} fill="#141413" fontFamily="system-ui,sans-serif">{fmt(total)}</text>
      <text x={cx} y={cx + 11} textAnchor="middle" fontSize={size * 0.082} fill="#6b7280" fontFamily="system-ui,sans-serif">Total</text>
    </svg>
  );
}

function Av({ initials: ini, color, size = 28 }: { initials: string; color: string; size?: number }) {
  return (
    <div style={{ width: size, height: size, borderRadius: "50%", background: color, display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.37, fontWeight: 600, color: "#fff", flexShrink: 0 }}>{ini}</div>
  );
}

// ponytail: program member is static config. §1.4 wants a loyalty_programs table — add with the POS/loyalty module.
const PROGRAM_MEMBER = [
  { icon: "ti-gift", label: "Diskon Birthday", desc: "10% di bulan ulang tahun", color: "#d97757" },
  { icon: "ti-cash-banknote", label: "Cashback Bulanan", desc: "2% dari total belanja", color: "#16a34a" },
  { icon: "ti-vaccine", label: "Gratis Vaksin", desc: "1x / tahun untuk member Gold+", color: "#2563eb" },
];

type DetailTab = "pembelian" | "program" | "catatan";

export function PelangganClient({ customers, isAdmin, bolehPoinManual = false, retensi = null, periode = null, categories, statusUlasan, cariAwal = "", pilihAwal, total, stats, halaman, hanyaTersembunyi = false }: {
  /** Satu halaman pelanggan (50 baris) hasil pencarian di server — bukan seluruh pelanggan. */
  customers: CustomerRow[];
  /** Jumlah pelanggan yang cocok dengan pencarian. */
  total: number;
  /** Ringkasan seluruh pelanggan, dihitung database. */
  stats: { total: number; member: number; tierCounts: Record<string, number> };
  halaman: { page: number; from: number; totalPages: number };
  isAdmin: boolean;
  /** D1: Owner atau peran berizin "Sesuaikan poin pelanggan" (dibaca dari database; fail-closed). */
  bolehPoinManual?: boolean;
  /** D2: saringan "tidak datang N bulan" (null = mati). `aktif` false = fungsi database belum terpasang. */
  retensi?: { bulan: number; aktif: boolean; batas: string; terakhir: Record<string, string> } | null;
  /** Saringan periode transaksi (null = mati). `aktif` false = fungsi database belum terpasang. */
  periode?: (Periode & { aktif: boolean; transaksi: Record<string, TransaksiPeriode> }) | null;
  categories: { id: string; nama: string; diskon_persen: number }[];
  statusUlasan: (StatusUlasan & { id: string })[];
  /** Kata kunci dari pencarian global — kotak cari langsung terisi. */
  cariAwal?: string;
  /** Pelanggan yang terakhir dipilih (?pilih=): dipulihkan saat Kembali dari halaman lain. */
  pilihAwal?: string;
  /** Daftar hanya menampilkan pelanggan yang disembunyikan dari kasir. */
  hanyaTersembunyi?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "/crm/pelanggan";
  const [memuat, startMemuat] = useTransition();
  // Pelanggan terpilih disimpan utuh supaya detailnya tetap tampil walau halaman/pencarian
  // daftar berganti; bila ada di daftar terbaru, data terbarunya yang dipakai.
  const [selSimpan, setSelSimpan] = useState<CustomerRow | null>(customers.find((c) => c.id === pilihAwal) ?? customers[0] ?? null);
  const selId = selSimpan?.id ?? null;
  const [tab, setTab] = useState<DetailTab>("pembelian");
  const [q, setQ] = useState(cariAwal);
  const [cariTerkirim, setCariTerkirim] = useState(cariAwal);
  const [detailByCustomer, setDetailByCustomer] = useState<Record<string, DetailPelanggan>>({});
  const detailRef = useRef<HTMLDivElement>(null);

  // Pencarian global di topbar bisa mengganti ?cari= saat halaman ini sudah terbuka.
  // Perubahan hasil ketikan sendiri (cariAwal == cariTerkirim) tidak menimpa kotak cari.
  const [cariProp, setCariProp] = useState(cariAwal);
  if (cariAwal !== cariProp) {
    setCariProp(cariAwal);
    if (cariAwal !== cariTerkirim) {
      setCariTerkirim(cariAwal);
      setQ(cariAwal);
      if (customers[0]) setSelSimpan(customers[0]);
    }
  }

  const buka = (cari: string, hal = 1) => {
    const params = new URLSearchParams();
    if (cari.trim()) params.set("cari", cari.trim());
    if (hal > 1) params.set("hal", String(hal));
    if (hanyaTersembunyi) params.set("tersembunyi", "1");
    if (retensi) params.set("tidak_datang", String(retensi.bulan));
    if (periode) { params.set("dari", periode.dari); params.set("sampai", periode.sampai); }
    const qs = params.toString();
    setCariTerkirim(cari.trim());
    startMemuat(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // Ketikan dikirim ke server setelah jeda singkat (pencarian dijalankan database).
  useEffect(() => {
    if (q.trim() === cariTerkirim.trim()) return;
    const jeda = setTimeout(() => buka(q), 350);
    return () => clearTimeout(jeda);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `buka` dibuat ulang tiap render.
  }, [q, cariTerkirim]);

  const pilihPelanggan = (id: string) => {
    const row = customers.find((c) => c.id === id);
    if (row) setSelSimpan(row);
    // Cerminkan pilihan ke alamat (tanpa memuat ulang) supaya Kembali dari riwayat medis/halaman lain membukanya lagi.
    const params = new URLSearchParams(window.location.search);
    params.set("pilih", id);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?${params.toString()}${window.location.hash}`);
    requestAnimationFrame(() => {
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const bukaRiwayatMedis = (petId: string) => {
    router.push(`/klinik/rekam-medis?pet=${encodeURIComponent(petId)}`);
  };

  const agg = { ...stats, nonMember: stats.total - stats.member, tierCounts: Object.fromEntries(TIER_ORDER.map((k) => [k, stats.tierCounts[k] ?? 0])) };
  const visibleCustomers = customers;
  const isianPeriode = periode ?? periodeBawaan();
  const transaksi = periode?.aktif ? periode.transaksi : null;

  const sel = customers.find((c) => c.id === selId) ?? selSimpan;
  const detail = sel ? detailByCustomer[sel.id] ?? null : null;

  useEffect(() => {
    if (!sel || detailByCustomer[sel.id]) return;
    let active = true;
    void detailPelanggan(sel.id).then((loaded) => {
      if (active) setDetailByCustomer((current) => ({ ...current, [sel.id]: loaded }));
    }).catch(() => {
      if (active) setDetailByCustomer((current) => ({ ...current, [sel.id]: { purchases: [], ledger: [], stat: null } }));
    });
    return () => { active = false; };
  }, [sel, detailByCustomer]);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/crm" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Data Pelanggan</span>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
        {/* Section 01: Stats */}
        <div className="crm-sec" style={{ marginBottom: 0 }}>
          <SecHeader num="01" title="DATA PELANGGAN" desc="Ringkasan pelanggan berdasarkan tier dan kategori." />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 7, marginBottom: 12 }}>
            {TIER_ORDER.map((k) => {
              const t = TIER_CFG[k];
              return (
                <div key={k} style={{ background: t.bg, border: `.5px solid ${t.bd}`, borderRadius: 8, padding: "10px 8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 6 }}>
                    <i className={`ti ${t.icon}`} style={{ color: t.color, fontSize: 15 }} />
                    <span style={{ fontSize: 8, fontWeight: 700, color: t.color, letterSpacing: ".05em" }}>{t.label.toUpperCase()}</span>
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "#141413", lineHeight: 1 }}>{fmt(agg.tierCounts[k])}</div>
                  <div style={{ fontSize: 9, color: "#6b7280", marginTop: 2 }}>Pelanggan</div>
                  <div style={{ fontSize: 9.5, color: t.color, marginTop: 2, fontWeight: 600 }}>{pctStr(agg.tierCounts[k], agg.total)}</div>
                </div>
              );
            })}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div style={{ border: ".5px solid var(--bd)", borderRadius: 8, padding: "12px 10px" }}>
              <div style={{ fontSize: 8.5, fontWeight: 600, color: "var(--tm)", letterSpacing: ".06em", marginBottom: 11 }}>KATEGORI KEANGGOTAAN</div>
              {[
                { iconColor: "#2563eb", iconBg: "#eff6ff", label: "MEMBER", count: agg.member, pctColor: "#2563eb" },
                { iconColor: "#9ca3af", iconBg: "#f3f4f6", label: "NON MEMBER", count: agg.nonMember, pctColor: "#6b7280" },
              ].map((row) => (
                <div key={row.label} style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 12 }}>
                  <div style={{ width: 32, height: 32, borderRadius: "50%", background: row.iconBg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <i className="ti ti-user" style={{ color: row.iconColor, fontSize: 15 }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 8.5, fontWeight: 700, color: row.pctColor, letterSpacing: ".04em" }}>{row.label}</div>
                    <div style={{ fontSize: 17, fontWeight: 700, color: "#141413", lineHeight: 1.1 }}>{fmt(row.count)}</div>
                    <div style={{ fontSize: 8.5, color: "var(--tm)" }}>Pelanggan</div>
                    <div style={{ fontSize: 10, color: row.pctColor, fontWeight: 600 }}>{pctStr(row.count, agg.total)}</div>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ border: ".5px solid var(--bd)", borderRadius: 8, padding: "12px 10px" }}>
              <div style={{ fontSize: 8.5, fontWeight: 600, color: "var(--tm)", letterSpacing: ".06em", marginBottom: 8 }}>DISTRIBUSI PELANGGAN</div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <Donut total={agg.total} memberFrac={agg.total ? agg.member / agg.total : 0} size={110} />
                <div style={{ width: "100%" }}>
                  {TIER_ORDER.map((k) => {
                    const t = TIER_CFG[k];
                    return (
                      <div key={k} style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 3 }}>
                        <div style={{ width: 9, height: 9, borderRadius: 2, background: t.bg, border: `.5px solid ${t.bd}`, flexShrink: 0 }} />
                        <span style={{ fontSize: 9, color: t.color }}>{t.label} ({pctStr(agg.tierCounts[k], agg.total)})</span>
                      </div>
                    );
                  })}
                  <div style={{ display: "flex", alignItems: "center", gap: 5, marginBottom: 3 }}>
                    <div style={{ width: 9, height: 9, borderRadius: 2, background: "#f3f4f6", border: ".5px solid #e5e7eb", flexShrink: 0 }} />
                    <span style={{ fontSize: 9, color: "#6b7280" }}>Non Member ({pctStr(agg.nonMember, agg.total)})</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Section 02: Customer List */}
        <div className="crm-sec" style={{ marginBottom: 0 }}>
          <SecHeader num="02" title="DAFTAR PELANGGAN" desc="Data pelanggan berdasarkan tier dan kategori." />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <div style={{ display: "flex", gap: 7 }}>
              <Link href="/crm/pelanggan/baru" className="btn-acc" style={{ fontSize: 11 }}>
                <i className="ti ti-plus" /> Tambah pelanggan
              </Link>
              {isAdmin && (
                <Link href="/pengaturan/impor/pelanggan" className="btn-def" style={{ fontSize: 11, textDecoration: "none" }}>
                  <i className="ti ti-file-spreadsheet" /> Impor dari Excel
                </Link>
              )}
              {isAdmin && (
                <Link href={hanyaTersembunyi ? "/crm/pelanggan" : "/crm/pelanggan?tersembunyi=1"} className="btn-def"
                  style={{ fontSize: 11, textDecoration: "none" }}>
                  <i className={hanyaTersembunyi ? "ti ti-users" : "ti ti-eye-off"} /> {hanyaTersembunyi ? "Semua pelanggan" : "Lihat yang disembunyikan"}
                </Link>
              )}
              <form method="get" action={pathname} aria-label="Saring pelanggan tidak datang" style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11 }}>
                {q.trim() && <input type="hidden" name="cari" value={q.trim()} />}
                {hanyaTersembunyi && <input type="hidden" name="tersembunyi" value="1" />}
                <label htmlFor="tidak_datang" style={{ color: "var(--tm)" }}>Tidak datang ≥</label>
                <select id="tidak_datang" name="tidak_datang" className="fi" defaultValue={String(retensi?.bulan ?? BULAN_BAWAAN)} style={{ fontSize: 11, width: "auto" }}>
                  {[...new Set([...PILIHAN_BULAN, retensi?.bulan ?? BULAN_BAWAAN])].sort((a, b) => a - b).map((b) => <option key={b} value={b}>{b} bulan</option>)}
                </select>
                <button type="submit" className="btn-def" style={{ fontSize: 11 }}><i className="ti ti-filter" /> Saring</button>
                {retensi && <Link href={pathname} className="btn-def" style={{ fontSize: 11, textDecoration: "none" }}>Hapus saringan</Link>}
              </form>
            </div>
            <div style={{ position: "relative", width: 220 }}>
              <input className="fi" placeholder="Cari nama / no. HP..." value={q} onChange={(e) => setQ(e.target.value)} style={{ fontSize: 11, paddingRight: 26 }} />
              <i className={memuat ? "ti ti-loader-2" : "ti ti-search"} style={{ position: "absolute", right: 7, top: "50%", transform: "translateY(-50%)", color: "var(--td)", fontSize: 11, pointerEvents: "none" }} />
            </div>
          </div>
          <form method="get" action={pathname} aria-label="Saring transaksi per periode" style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 5, fontSize: 11, marginBottom: 10 }}>
            {q.trim() && <input type="hidden" name="cari" value={q.trim()} />}
            {hanyaTersembunyi && <input type="hidden" name="tersembunyi" value="1" />}
            <label htmlFor="periode_dari" style={{ color: "var(--tm)" }}>Transaksi dari</label>
            <input id="periode_dari" type="date" name="dari" required className="fi" defaultValue={isianPeriode.dari} style={{ fontSize: 11, width: "auto" }} />
            <label htmlFor="periode_sampai" style={{ color: "var(--tm)" }}>sampai</label>
            <input id="periode_sampai" type="date" name="sampai" required className="fi" defaultValue={isianPeriode.sampai} style={{ fontSize: 11, width: "auto" }} />
            <button type="submit" className="btn-def" style={{ fontSize: 11 }}><i className="ti ti-filter" /> Tampilkan</button>
            {periode && <Link href={pathname} className="btn-def" style={{ fontSize: 11, textDecoration: "none" }}>Hapus saringan</Link>}
          </form>
          {periode && (
            <div role="status" style={{ fontSize: 11, marginBottom: 8, padding: "6px 10px", borderRadius: 6, background: periode.aktif ? "#eff6ff" : "#fef2f2", color: periode.aktif ? "#1e40af" : "#b91c1c" }}>
              {periode.aktif
                ? <><b>{fmt(total)} pelanggan</b> bertransaksi {fmtDate(periode.dari)} – {fmtDate(periode.sampai)}, urut dari yang paling sering. Gabungan petshop, online, klinik (yang sudah lunas), dan faktur grosir di cabang yang bisa kamu akses.</>
                : <>Saringan periode belum aktif — menampilkan semua pelanggan.</>}
            </div>
          )}
          {retensi && (
            <div role="status" style={{ fontSize: 11, marginBottom: 8, padding: "6px 10px", borderRadius: 6, background: retensi.aktif ? "#fff7ed" : "#fef2f2", color: retensi.aktif ? "#9a3412" : "#b91c1c" }}>
              {retensi.aktif
                ? <>Pelanggan yang <b>tidak datang {retensi.bulan} bulan</b> terakhir (terakhir datang sebelum {fmtDate(retensi.batas)}): {fmt(total)} pelanggan. Dihitung dari transaksi petshop/online & kunjungan klinik di semua cabang; penjualan petshop sebelum 1 Nov 2026 belum tercatat.</>
                : <>Saringan &quot;tidak datang&quot; belum aktif — menampilkan semua pelanggan.</>}
            </div>
          )}
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 500 }}>
              <thead>
                <tr>
                  <th>No.</th><th>Nama Pelanggan</th><th>Kategori</th><th>Ulasan</th><th>Tier</th>
                  {transaksi && <th style={{ textAlign: "center" }}>Transaksi</th>}
                  <th style={{ textAlign: "right" }}>{transaksi ? "Belanja Periode Ini" : "Total Pembelian"}</th>
                  <th style={{ textAlign: "center" }}>Anabul</th>
                  <th>{transaksi ? "Transaksi Terakhir" : retensi?.aktif ? "Terakhir Datang" : "Terdaftar Sejak"}</th><th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {visibleCustomers.map((c, i) => (
                  <tr key={c.id} style={{ cursor: "pointer", background: selId === c.id ? "rgba(217,119,87,.06)" : undefined, transition: "background .1s" }} onClick={() => pilihPelanggan(c.id)}>
                    <td style={{ color: "var(--td)", fontSize: 11 }}>{halaman.from + i + 1}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <Av initials={initials(c.name)} color={colorFor(c.id)} size={25} />
                        <span style={{ fontWeight: 500, fontSize: 11.5 }}>{c.name}</span>
                        {c.hidden_at && <SembunyiBadge />}
                      </div>
                    </td>
                    <td><KategoriBadge v={namaGolongan(c)} /></td>
                    <td>{ulasan(c) ? <UlasanBadge s={ulasan(c)!} size={10} /> : <span style={{ color: "var(--td)", fontSize: 10.5 }}>—</span>}</td>
                    <td><TierBadge c={c} /></td>
                    {transaksi && <td style={{ textAlign: "center", fontWeight: 600, fontSize: 11 }}>{fmt(transaksi[c.id]?.jumlah ?? 0)}x</td>}
                    <td style={{ textAlign: "right", fontWeight: 500, fontSize: 11 }}>{rp(transaksi ? transaksi[c.id]?.total ?? 0 : c.total_spending)}</td>
                    <td style={{ textAlign: "center" }}>{c.pets.length}</td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{transaksi ? fmtDate(transaksi[c.id]?.terakhir ?? null) : retensi?.aktif ? (retensi.terakhir[c.id] ? fmtDate(retensi.terakhir[c.id]) : "—") : fmtDate(c.created_at)}</td>
                    <td>
                      <button className="back-btn" title="Buka detail & anabul" aria-label={`Buka detail ${c.name}`} onClick={(e) => { e.stopPropagation(); pilihPelanggan(c.id); }}>
                        <i className="ti ti-eye" />
                      </button>
                    </td>
                  </tr>
                ))}
                {customers.length === 0 && (
                  <tr><td colSpan={transaksi ? 10 : 9} style={{ textAlign: "center", color: "var(--td)", padding: "16px 0", fontSize: 11 }}>{transaksi ? "Tidak ada pelanggan yang bertransaksi di periode ini." : hanyaTersembunyi ? "Belum ada pelanggan yang disembunyikan." : "Tidak ada pelanggan."}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <nav aria-label="Halaman pelanggan" style={{ marginTop: 10, fontSize: 11, color: "var(--tm)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span>Menampilkan {total ? halaman.from + 1 : 0}–{halaman.from + customers.length} dari {fmt(total)} hasil · {fmt(stats.total)} pelanggan · Halaman {halaman.page}/{halaman.totalPages}</span>
            <button type="button" className="btn-def" disabled={memuat || halaman.page === 1} onClick={() => buka(cariTerkirim, halaman.page - 1)}>Sebelumnya</button>
            <button type="button" className="btn-def" disabled={memuat || halaman.page === halaman.totalPages} onClick={() => buka(cariTerkirim, halaman.page + 1)}>Berikutnya</button>
          </nav>
        </div>
      </div>

      {/* Section 03: Pets + detail */}
      <div ref={detailRef} className="crm-sec" style={{ scrollMarginTop: 96 }}>
        <SecHeader num="03" title="DATA ANABUL PELANGGAN" desc="Rincian hewan peliharaan (anabul) yang terdaftar pada pelanggan terpilih." />
        {!sel ? (
          <div style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 12 }}>Pilih pelanggan untuk lihat detail.</div>
        ) : (
          <>
            <div className="grid2" style={{ alignItems: "start" }}>
              <div style={{ border: ".5px solid var(--bd)", borderRadius: 10, padding: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, paddingBottom: 12, borderBottom: ".5px solid var(--bd)" }}>
                  <Av initials={initials(sel.name)} color={colorFor(sel.id)} size={40} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{sel.name}</div>
                    <div style={{ marginTop: 4, display: "flex", gap: 5, flexWrap: "wrap" }}>
                      <KategoriBadge v={namaGolongan(sel)} /><TierBadge c={sel} />
                      {ulasan(sel) && <UlasanBadge s={ulasan(sel)!} />}
                      {sel.hidden_at && <SembunyiBadge />}
                    </div>
                    {sel.hidden_at && (
                      <div style={{ marginTop: 6, fontSize: 10, color: "#92400e", background: "#fffbeb", border: ".5px solid #fcd34d", borderRadius: 6, padding: "5px 8px" }}>
                        Tidak muncul saat kasir/POS mencari pelanggan sejak {fmtDate(sel.hidden_at)}.
                        {sel.hidden_reason ? <> Alasan: {sel.hidden_reason}</> : null} Riwayat transaksi tetap utuh.
                      </div>
                    )}
                    {isAdmin && (
                      <form action={updateKategoriPelanggan} style={{ marginTop: 6, display: "flex", gap: 6, alignItems: "center" }}>
                        <input type="hidden" name="id" value={sel.id} />
                        <label style={{ fontSize: 10, color: "var(--tm)" }}>Golongan:</label>
                        <select name="category_id" defaultValue={sel.category_id ?? ""} className="fi" style={{ width: "auto", fontSize: 11, padding: "4px 8px" }} key={`kat-${sel.id}`}>
                          <option value="">— tanpa golongan —</option>
                          {categories.map((k) => (
                            <option key={k.id} value={k.id}>
                              {k.nama}{k.diskon_persen > 0 ? ` (${k.diskon_persen}%)` : ""}
                            </option>
                          ))}
                        </select>
                        <button type="submit" className="btn-acc" style={{ fontSize: 10, padding: "4px 10px" }}>Simpan</button>
                      </form>
                    )}
                    {isAdmin && (
                      <form action={updateUlasanPelanggan} style={{ marginTop: 6, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <input type="hidden" name="id" value={sel.id} />
                        <label style={{ fontSize: 10, color: "var(--tm)" }}>Ulasan:</label>
                        <select name="review_status_id" defaultValue={sel.review_status_id ?? ""} className="fi"
                          style={{ width: "auto", fontSize: 11, padding: "4px 8px" }} key={`ulasan-${sel.id}`}>
                          <option value="">— belum dinilai —</option>
                          {statusUlasan.map((u) => <option key={u.id} value={u.id}>{u.nama}</option>)}
                        </select>
                        <input name="review_catatan" defaultValue={sel.review_catatan ?? ""} className="fi" maxLength={500}
                          placeholder='Catatan internal, mis. "sering komplain antrian"'
                          title="Catatan khusus tim — tampil di kasir, antrian & pembayaran klinik. Tidak tercetak di struk/invoice."
                          aria-label="Catatan internal"
                          style={{ width: 240, fontSize: 11, padding: "4px 8px" }} key={`ulasancat-${sel.id}`} />
                        <button type="submit" className="btn-acc" style={{ fontSize: 10, padding: "4px 10px" }}>Simpan</button>
                      </form>
                    )}
                    {isAdmin && (
                      <form action={aturSembunyiPelanggan} key={`sembunyi-${sel.id}-${sel.hidden_at ?? ""}`}
                        onSubmit={(e) => {
                          if (!sel.hidden_at && !window.confirm(`Sembunyikan "${sel.name}" dari pencarian kasir & POS?\n\nRiwayat transaksinya tetap utuh dan bisa ditampilkan lagi kapan saja.`)) e.preventDefault();
                        }}
                        style={{ marginTop: 6, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <input type="hidden" name="id" value={sel.id} />
                        <input type="hidden" name="nama" value={sel.name} />
                        <input type="hidden" name="aksi" value={sel.hidden_at ? "tampilkan" : "sembunyikan"} />
                        <label style={{ fontSize: 10, color: "var(--tm)" }}>Di kasir:</label>
                        {!sel.hidden_at && (
                          <input name="hidden_reason" className="fi" maxLength={300} placeholder='Alasan, mis. "kartu umum, sering salah pilih"'
                            style={{ width: 210, fontSize: 11, padding: "4px 8px" }} />
                        )}
                        <button type="submit" className="btn-def" style={{ fontSize: 10, padding: "4px 10px" }}>
                          <i className={sel.hidden_at ? "ti ti-eye" : "ti ti-eye-off"} /> {sel.hidden_at ? "Tampilkan lagi" : "Sembunyikan dari kasir"}
                        </button>
                      </form>
                    )}
                  </div>
                  <div style={{ fontSize: 9.5, color: "var(--td)", textAlign: "right" }}>Terdaftar sejak<br />{fmtDate(sel.created_at)}</div>
                </div>
                {([
                  { icon: "ti-phone", label: "No. Handphone", val: sel.phone },
                  { icon: "ti-mail", label: "Email", val: sel.email ?? "—" },
                  { icon: "ti-briefcase", label: "Pekerjaan", val: sel.pekerjaan ?? "—" },
                  { icon: "ti-map-pin", label: "Alamat", val: sel.address ?? "—" },
                  { icon: "ti-broadcast", label: "Sumber Info", val: sel.sumber_info ?? "—" },
                  { icon: "ti-cash", label: "Total Pembelian", val: rp(sel.total_spending) },
                  { icon: "ti-star", label: "Poin Reward", val: `${fmt(sel.points)} Poin` },
                ] as const).map((row) => (
                  <div key={row.label} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 0", borderBottom: ".5px solid var(--bd)" }}>
                    <i className={`ti ${row.icon}`} style={{ color: "var(--tm)", fontSize: 14, width: 18, textAlign: "center" }} />
                    <span style={{ fontSize: 11, color: "var(--tm)", flex: 1 }}>{row.label}</span>
                    <span style={{ fontSize: 11, fontWeight: 500, textAlign: "right", maxWidth: 180 }}>{row.val}</span>
                  </div>
                ))}
                {isAdmin && (
                  <details key={`ubah-${sel.id}`} style={{ marginTop: 10 }}>
                    <summary className="btn-def" style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, padding: "5px 10px", cursor: "pointer", listStyle: "none" }}>
                      <i className="ti ti-pencil" /> Ubah data pelanggan
                    </summary>
                    <form action={ubahDataPelanggan} aria-label="Ubah data pelanggan" style={{ marginTop: 8, display: "grid", gap: 8, padding: 10, border: ".5px solid var(--bd)", borderRadius: 8 }}>
                      <input type="hidden" name="id" value={sel.id} />
                      <input type="hidden" name="phone" value={sel.phone} />
                      <label style={{ fontSize: 10, color: "var(--tm)" }}>Nama pemilik
                        <input name="nama" className="fi" required maxLength={100} defaultValue={sel.name} style={{ display: "block", width: "100%", fontSize: 12 }} />
                      </label>
                      <label style={{ fontSize: 10, color: "var(--tm)" }}>Email
                        <input name="email" inputMode="email" className="fi" maxLength={120} defaultValue={sel.email ?? ""} style={{ display: "block", width: "100%", fontSize: 12 }} />
                      </label>
                      <label style={{ fontSize: 10, color: "var(--tm)" }}>Pekerjaan
                        <input name="pekerjaan" className="fi" maxLength={80} defaultValue={sel.pekerjaan ?? ""} style={{ display: "block", width: "100%", fontSize: 12 }} />
                      </label>
                      <label style={{ fontSize: 10, color: "var(--tm)" }}>Alamat
                        <textarea name="alamat" className="fi" maxLength={500} rows={2} defaultValue={sel.address ?? ""} style={{ display: "block", width: "100%", fontSize: 12 }} />
                      </label>
                      <div style={{ fontSize: 10, color: "var(--tm)" }}>No. HP tidak bisa diubah di sini karena dipakai untuk mencari pelanggan di kasir & pendaftaran.</div>
                      <button type="submit" className="btn-acc" style={{ justifySelf: "start", fontSize: 11, padding: "5px 12px" }}>Simpan perubahan</button>
                    </form>
                  </details>
                )}
                <GroomingLoyaltiBaris key={`gl-${sel.id}`} id={sel.id} />
                {bolehPoinManual && <SesuaikanPoinForm key={`poin-${sel.id}`} id={sel.id} phone={sel.phone} saldo={Number(sel.points ?? 0)} />}
                {isAdmin && <ActivityHistoryLink entity="customers" id={sel.id} />}
                {isAdmin && detail?.stat && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: ".5px solid var(--bd)" }}>
                    <div style={{ fontSize: 9, fontWeight: 700, color: "var(--tm)", letterSpacing: ".06em", marginBottom: 6 }}>RINCIAN TRANSAKSI (ADMIN)</div>
                    {[
                      { unit: "Petshop", count: detail.stat.petshopCount, total: detail.stat.petshopTotal },
                      { unit: "Online (WA)", count: detail.stat.onlineCount, total: detail.stat.onlineTotal },
                      { unit: "Klinik", count: detail.stat.klinikCount, total: detail.stat.klinikTotal },
                    ].map((u) => (
                      <div key={u.unit} style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, color: "var(--tm)", margin: "3px 0" }}>
                        <span>{u.unit}</span>
                        <span>{u.count}x · {rp(u.total)} · rata2 {rp(u.count ? u.total / u.count : 0)}</span>
                      </div>
                    ))}
                    {(detail.perCabang?.length ?? 0) > 1 && (
                      <>
                        <div style={{ fontSize: 9, fontWeight: 700, color: "var(--tm)", letterSpacing: ".06em", margin: "10px 0 6px" }}>PER CABANG</div>
                        {detail.perCabang!.map((c) => (
                          <div key={c.cabang} style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, color: "var(--tm)", margin: "3px 0" }}>
                            <span>{c.cabang}</span>
                            <span>{c.count}x · {rp(c.total)}</span>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}
                <div style={{ marginTop: 12, paddingTop: 12, borderTop: ".5px solid var(--bd)" }}>
                  <div style={{ fontSize: 9, fontWeight: 700, color: "var(--tm)", letterSpacing: ".06em", marginBottom: 5 }}>CATATAN</div>
                  <div style={{ fontSize: 10.5, color: "var(--tm)", lineHeight: 1.5 }}>{sel.catatan ?? "—"}</div>
                  {(ulasan(sel) || sel.review_catatan) && (
                    <div style={{ marginTop: 8, fontSize: 10.5, color: "var(--tm)", lineHeight: 1.5 }}>
                      {ulasan(sel)
                        ? <b style={{ color: ulasan(sel)!.warna }}>{ulasan(sel)!.nama}</b>
                        : <b>Catatan internal</b>}
                      {sel.review_catatan ? ` — ${sel.review_catatan}` : ""}
                      {sel.review_updated_at && (
                        <span style={{ color: "var(--td)" }}> · dicatat {fmtDate(sel.review_updated_at)}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <span style={{ fontWeight: 600, fontSize: 12, letterSpacing: ".03em" }}>DAFTAR ANABUL</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 10, color: "var(--td)" }}>{sel.pets.length} ekor</span>
                    <Link href={`/crm/anabul/baru?customer=${sel.id}`} className="btn-acc" style={{ fontSize: 10, padding: "4px 9px" }}>
                      <i className="ti ti-plus" /> Tambah anabul
                    </Link>
                  </div>
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table className="tbl" style={{ minWidth: 700 }}>
                    <thead>
                      <tr>
                        <th>No.</th><th>Nama</th><th>Jenis</th><th>Ras</th><th>Kelamin</th>
                        <th>Usia</th><th>Gol. Darah</th><th>Steril</th><th>Status</th><th />
                      </tr>
                    </thead>
                    <tbody>
                      {sel.pets.map((p, i) => (
                        <tr key={p.id} tabIndex={0} role="link" aria-label={`Buka riwayat medis ${p.name}`} style={{ cursor: "pointer" }} onClick={() => bukaRiwayatMedis(p.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bukaRiwayatMedis(p.id); } }}>
                          <td style={{ color: "var(--td)", fontSize: 11 }}>{i + 1}</td>
                          <td style={{ fontWeight: 500 }}>{p.name}</td>
                          <td style={{ color: "var(--tm)" }}>{p.species ?? "—"}</td>
                          <td style={{ fontSize: 11, color: "var(--tm)" }}>{p.breed ?? "—"}</td>
                          <td>
                            <span style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 11, color: p.gender === "Jantan" ? "#2563eb" : "#db2777" }}>
                              <i className={`ti ti-gender-${p.gender === "Jantan" ? "male" : "female"}`} style={{ fontSize: 13 }} />{p.gender ?? "—"}
                            </span>
                          </td>
                          <td style={{ fontSize: 11, color: "var(--tm)" }}>{usia(p.dob)}</td>
                          <td>{p.golongan_darah ? <span className="bge r">{p.golongan_darah}</span> : <span style={{ color: "var(--td)" }}>—</span>}</td>
                          <td style={{ fontSize: 11, color: "var(--tm)" }}>{p.sterilisasi ?? "—"}</td>
                          <td><span className={`bge ${p.status === "Aktif" ? "g" : p.status === "RIP" ? "x" : "o"}`}>{p.status}</span></td>
                          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                            {isAdmin && <Link href={`/crm/anabul/transfer?pet=${encodeURIComponent(p.id)}`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} className="btn-def" style={{ textDecoration: "none", padding: "4px 8px", fontSize: 10 }}>Transfer pemilik</Link>}
                            <Link href={`/klinik/rekam-medis?pet=${encodeURIComponent(p.id)}`} onClick={(e) => e.stopPropagation()} className="btn-def" style={{ textDecoration: "none", padding: "4px 8px", fontSize: 10 }}>
                              <i className="ti ti-medical-cross" /> Riwayat medis
                            </Link>
                          </td>
                        </tr>
                      ))}
                      {sel.pets.length === 0 && (
                        <tr><td colSpan={10} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}>Belum ada anabul terdaftar</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div style={{ marginTop: 18, paddingTop: 16, borderTop: ".5px solid var(--bd)" }}>
              <div style={{ display: "flex", gap: 4, marginBottom: 12 }}>
                {([
                  { key: "pembelian", label: "Riwayat Pembelian" },
                  { key: "program", label: "Program & Poin" },
                  { key: "catatan", label: "Catatan" },
                ] as const).map((t) => (
                  <button key={t.key} onClick={() => setTab(t.key)} style={{
                    padding: "6px 14px", fontSize: 11.5, fontWeight: 500, borderRadius: 7, cursor: "pointer", border: ".5px solid var(--bd)",
                    background: tab === t.key ? "var(--sb)" : "#fff", color: tab === t.key ? "#fff" : "var(--tm)",
                  }}>{t.label}</button>
                ))}
              </div>

              {tab === "pembelian" && (
                <div style={{ overflowX: "auto" }}>
                  <table className="tbl" style={{ minWidth: 540 }}>
                    <thead>
                      <tr><th>Tanggal</th><th>Produk</th><th>Anabul</th><th style={{ textAlign: "center" }}>Qty</th><th style={{ textAlign: "right" }}>Total</th><th>Cabang</th></tr>
                    </thead>
                    <tbody>
                      {(detail?.purchases ?? []).map((p, i) => (
                        <tr key={i}>
                          <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDate(p.tgl)}</td>
                          <td style={{ fontWeight: 500 }}>{p.produk}</td>
                          <td style={{ fontSize: 11, color: "var(--tm)" }}>{p.anabul}</td>
                          <td style={{ textAlign: "center" }}>{p.qty}</td>
                          <td style={{ textAlign: "right", fontSize: 11, fontWeight: 500 }}>{rp(p.total)}</td>
                          <td style={{ fontSize: 11, color: "var(--tm)" }}>{p.cabang}</td>
                        </tr>
                      ))}
                      {!detail && (
                        <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}><i className="ti ti-loader-2 ti-spin" /> Memuat riwayat pelanggan…</td></tr>
                      )}
                      {detail && detail.purchases.length === 0 && (
                        <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}>Belum ada transaksi.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === "program" && (
                <div className="grid2" style={{ alignItems: "start" }}>
                  <div>
                    <div style={{ fontSize: 9, fontWeight: 700, color: "var(--tm)", letterSpacing: ".06em", marginBottom: 8 }}>PROGRAM MEMBER</div>
                    {PROGRAM_MEMBER.map((p) => (
                      <div key={p.label} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", border: ".5px solid var(--bd)", borderRadius: 8, marginBottom: 7 }}>
                        <div style={{ width: 30, height: 30, borderRadius: 7, background: `${p.color}1a`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                          <i className={`ti ${p.icon}`} style={{ color: p.color, fontSize: 15 }} />
                        </div>
                        <div>
                          <div style={{ fontSize: 11.5, fontWeight: 600 }}>{p.label}</div>
                          <div style={{ fontSize: 10, color: "var(--tm)" }}>{p.desc}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
                      <span style={{ fontSize: 9, fontWeight: 700, color: "var(--tm)", letterSpacing: ".06em" }}>POIN REWARD</span>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--acc)" }}>{fmt(sel.points)} poin</span>
                    </div>
                    <div style={{ overflowX: "auto" }}>
                      <table className="tbl">
                        <thead><tr><th>Tanggal</th><th>Deskripsi</th><th style={{ textAlign: "right" }}>Poin</th><th style={{ textAlign: "right" }}>Saldo</th></tr></thead>
                        <tbody>
                          {(detail?.ledger ?? []).map((l, i) => (
                            <tr key={i}>
                              <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDate(l.tgl)}</td>
                              <td style={{ fontSize: 11 }}>{l.desc}</td>
                              <td style={{ textAlign: "right", fontSize: 11, fontWeight: 600, color: l.delta >= 0 ? "#15803d" : "#b91c1c" }}>{l.delta >= 0 ? "+" : ""}{l.delta}</td>
                              <td style={{ textAlign: "right", fontSize: 11 }}>{fmt(l.saldo)}</td>
                            </tr>
                          ))}
                          {!detail && (
                            <tr><td colSpan={4} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}><i className="ti ti-loader-2 ti-spin" /> Memuat riwayat poin…</td></tr>
                          )}
                          {detail && detail.ledger.length === 0 && (
                            <tr><td colSpan={4} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}>Belum ada riwayat poin.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {tab === "catatan" && (
                <div style={{ fontSize: 11.5, color: "var(--tm)", lineHeight: 1.6, padding: "4px 0" }}>{sel.catatan ?? "—"}</div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

function SembunyiBadge() {
  return (
    <span title="Tidak muncul saat kasir/POS mencari pelanggan"
      style={{ fontSize: 9, fontWeight: 600, color: "#92400e", background: "#fef3c7", border: ".5px solid #fcd34d", borderRadius: 4, padding: "1px 6px", whiteSpace: "nowrap" }}>
      <i className="ti ti-eye-off" /> Disembunyikan
    </span>
  );
}
