import Link from "next/link";
import type { CSSProperties } from "react";
import { ListPagination } from "@/components/ListPagination";
import { createClient } from "@/lib/supabase/server";
import { infoHalaman } from "@/lib/pagination";
import {
  LABEL_UNIT, PER_HALAMAN, SEGMEN, UNIT, URUTAN, argumenRpc, bacaFilterSegmen, bacaJawabanSegmen, parameterFilter, pctTeks, pesanGalatSegmen, statusBaris, tautanKartuPelanggan, tautanSegmen,
  type BarisSegmen, type FilterSegmen, type JawabanSegmen, type SegmenId,
} from "@/lib/grooming-loyalti-segmen";
import { GroomingLoyaltiTab } from "../GroomingLoyaltiTab";

// Segmen Grooming (Andri, 8 Des 2026): siapa yang belum pernah grooming, siapa tinggal 1-3 lagi dari gratis, siapa berhak. HANYA BACA: satu RPC `loyalti_grooming_segmen`
// (Owner/Admin/Admin Umum/Finance yang melihat semua cabang; Finance hanya 4 digit akhir nomor; unduhan hanya Owner/Admin/Admin Umum). Berjalan walau program belum dinyalakan
// (stempel = hitungan dari nota lunas + sheet impor). Saringan = formulir GET (Enter hanya mencari ulang, tidak menulis apa pun).
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const tgl = (s: string | null) => (s ? s.slice(0, 10) : "-");

type Sp = { segmen?: string; cabang?: string; unit?: string; anjing?: string; cari?: string; urut?: string; hal?: string };

const chip = (aktif: boolean): CSSProperties => ({
  display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 11px", borderRadius: 16, fontSize: 11.5, textDecoration: "none", border: ".5px solid " + (aktif ? "#bfdbfe" : "var(--bd, #e5e7eb)"),
  background: aktif ? "#eff6ff" : "#fff", color: aktif ? "#2563eb" : "inherit", fontWeight: aktif ? 700 : 500,
});

function Kartu({ judul, nilai, catatan, warna }: { judul: string; nilai: string; catatan?: string; warna?: string }) {
  return (
    <div className="crm-sec" style={{ margin: 0, padding: "10px 12px", minWidth: 150, flex: "1 1 150px" }}>
      <div style={{ fontSize: 9.5, color: "var(--td)", textTransform: "uppercase", letterSpacing: 0.3 }}>{judul}</div>
      <div style={{ fontSize: 19, fontWeight: 800, color: warna ?? "var(--sb)" }}>{nilai}</div>
      {catatan && <div style={{ fontSize: 10.5, color: "var(--td)" }}>{catatan}</div>}
    </div>
  );
}

export default async function SegmenGroomingLoyaltiPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const f: FilterSegmen = bacaFilterSegmen(sp);
  const supabase = await createClient();
  let jawab: JawabanSegmen | null = null, galat: string | null = null;
  const baca = async (hal: number) => {
    const { data, error } = await supabase.rpc("loyalti_grooming_segmen", argumenRpc({ ...f, hal }));
    if (error) return { galat: pesanGalatSegmen(error), jawab: null };
    const j = bacaJawabanSegmen(data);
    return j ? { galat: null, jawab: j } : { galat: pesanGalatSegmen(null), jawab: null };
  };
  let hasil = await baca(f.hal);
  // Halaman di luar jangkauan (filter diperketat): buka halaman 1, bukan daftar kosong yang menyesatkan.
  if (hasil.jawab && f.hal > 1 && infoHalaman(f.hal, hasil.jawab.total, PER_HALAMAN).page !== f.hal) hasil = await baca(1);
  jawab = hasil.jawab; galat = hasil.galat;
  let bolehPengaturan = false;
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
    bolehPengaturan = !!me && ["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role);
  } catch { bolehPengaturan = false; }

  const dasar = "/crm/grooming-loyalti/segmen";
  const r = jawab?.ringkasan;
  const pageInfo = infoHalaman(f.hal, jawab?.total ?? 0, PER_HALAMAN);
  const query: Record<string, string> = Object.fromEntries(parameterFilter({ ...f, hal: 1 }).entries());
  const angkaChip: Record<SegmenId, number | null> = r ? {
    semua: r.pelanggan_semua, belum_pernah: r.belum_pernah_aktif, tinggal_1: r.tinggal_1, tinggal_2: r.tinggal_2, tinggal_3: r.tinggal_3, berhak: r.berhak, hampir_kedaluwarsa: r.hampir_kedaluwarsa,
  } : { semua: null, belum_pernah: null, tinggal_1: null, tinggal_2: null, tinggal_3: null, berhak: null, hampir_kedaluwarsa: null };
  const unduh = (format: "xlsx" | "csv") => `${dasar}/unduh?${new URLSearchParams([["format", format], ...parameterFilter({ ...f, hal: 1 }).entries()])}`;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11, flexWrap: "wrap" }}>
        <Link href="/crm" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Segmen Grooming</span>
      </div>
      <div style={{ marginBottom: 11 }}><GroomingLoyaltiTab aktif="segmen" bolehPengaturan={bolehPengaturan} /></div>
      {galat && <div role="alert" className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginBottom: 12 }}><i className="ti ti-alert-circle" /> {galat}</div>}
      {jawab && r && (
        <>
          <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", marginBottom: 12, fontSize: 11 }}>
            <i className="ti ti-info-circle" />{" "}
            {jawab.program_aktif ? "Stempel dari buku Grooming Loyalti." : "Program belum dinyalakan: stempel adalah perkiraan hitungan dari nota lunas dan sheet impor (belum ada voucher terbit)."}{" "}
            Grooming sebelum sistem berjalan (31 Okt 2026) yang tidak ada di sheet tidak terlihat. Data per {jawab.hari}.
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            <Kartu judul="Pelanggan aktif" nilai={r.pelanggan_aktif.toLocaleString("id-ID")} catatan={`bertransaksi sejak sistem berjalan; semua pelanggan ${r.pelanggan_semua.toLocaleString("id-ID")}`} />
            <Kartu judul="Belum pernah grooming (aktif)" nilai={pctTeks(r.pct_belum_aktif)} catatan={`${r.belum_pernah_aktif.toLocaleString("id-ID")} orang`} warna="#b45309" />
            <Kartu judul="Petshop saja" nilai={pctTeks(r.unit.petshop.pct)} catatan={`${r.unit.petshop.belum_pernah.toLocaleString("id-ID")} dari ${r.unit.petshop.aktif.toLocaleString("id-ID")} belum pernah`} />
            <Kartu judul="Klinik saja" nilai={pctTeks(r.unit.klinik.pct)} catatan={`${r.unit.klinik.belum_pernah.toLocaleString("id-ID")} dari ${r.unit.klinik.aktif.toLocaleString("id-ID")} belum pernah`} />
            <Kartu judul="Petshop + klinik" nilai={pctTeks(r.unit.keduanya.pct)} catatan={`${r.unit.keduanya.belum_pernah.toLocaleString("id-ID")} dari ${r.unit.keduanya.aktif.toLocaleString("id-ID")} belum pernah`} />
            <Kartu judul="Berhak gratis" nilai={r.berhak.toLocaleString("id-ID")} catatan={`tinggal 1: ${r.tinggal_1} · tinggal 2: ${r.tinggal_2} · tinggal 3: ${r.tinggal_3}`} warna="#15803d" />
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }} role="group" aria-label="Segmen">
            {SEGMEN.map((s) => (
              <Link key={s.id} href={tautanSegmen(dasar, { ...f, segmen: s.id, urut: undefined, hal: 1 })} style={chip(f.segmen === s.id)} aria-current={f.segmen === s.id ? "true" : undefined}>
                {s.label}{angkaChip[s.id] !== null && <b>{angkaChip[s.id]!.toLocaleString("id-ID")}</b>}
              </Link>
            ))}
          </div>
          <form method="get" action={dasar} className="crm-sec" style={{ marginBottom: 10, padding: "10px 12px" }}>
            <input type="hidden" name="segmen" value={f.segmen} />
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
              <div><label className="flab" htmlFor="seg-cari">Cari nama</label><input id="seg-cari" className="fi" type="search" name="cari" defaultValue={f.cari} maxLength={60} placeholder="mis. Rina" autoComplete="off" /></div>
              <div><label className="flab" htmlFor="seg-cabang">Cabang terakhir belanja</label>
                <select id="seg-cabang" className="fi" name="cabang" defaultValue={f.cabang ?? ""}>
                  <option value="">Semua cabang</option>
                  {jawab.per_cabang.map((c) => <option key={c.cabang_id} value={c.cabang_id}>{c.cabang}</option>)}
                </select></div>
              <div><label className="flab" htmlFor="seg-unit">Belanja di</label>
                <select id="seg-unit" className="fi" name="unit" defaultValue={f.unit ?? ""}>
                  <option value="">Petshop / klinik / keduanya</option>
                  {UNIT.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                </select></div>
              <div><label className="flab" htmlFor="seg-anjing">Hewan</label>
                <select id="seg-anjing" className="fi" name="anjing" defaultValue={f.anjing === null ? "" : f.anjing ? "ya" : "tidak"}>
                  <option value="">Semua</option><option value="ya">Punya anjing</option><option value="tidak">Tanpa anjing tercatat</option>
                </select></div>
              <div><label className="flab" htmlFor="seg-urut">Urutkan</label>
                <select id="seg-urut" className="fi" name="urut" defaultValue={f.urut}>
                  {URUTAN.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                </select></div>
              <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
              <Link href={tautanSegmen(dasar, { segmen: f.segmen })} className="btn-def" style={{ textDecoration: "none" }}>Bersihkan</Link>
            </div>
          </form>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8, fontSize: 11 }}>
            <span><b>{jawab.total.toLocaleString("id-ID")}</b> pelanggan sesuai saringan</span>
            {jawab.nomor_penuh ? (
              <>
                <a className="btn-def" style={{ textDecoration: "none" }} href={unduh("xlsx")} download><i className="ti ti-file-spreadsheet" /> Unduh Excel</a>
                <a className="btn-def" style={{ textDecoration: "none" }} href={unduh("csv")} download><i className="ti ti-file-text" /> Unduh CSV</a>
                <span style={{ color: "var(--td)" }}>Berkas memuat nomor HP lengkap: jangan dibagikan di luar tim.</span>
              </>
            ) : <span style={{ color: "var(--td)" }}>Nomor HP hanya 4 digit akhir untuk peran ini; unduhan hanya untuk Owner, Admin, Admin Umum.</span>}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" aria-label="Segmen grooming pelanggan" style={{ minWidth: 980 }}>
              <thead><tr>
                <th>Pelanggan</th><th>No HP</th><th>Status</th><th style={{ textAlign: "center" }}>Stempel</th><th>Kartu berakhir</th><th>Grooming terakhir</th><th>Cabang terakhir</th><th>Belanja di</th>
                <th style={{ textAlign: "center" }}>Anjing / Kucing</th><th style={{ textAlign: "right" }}>Belanja 90 hari</th>
              </tr></thead>
              <tbody>
                {jawab.baris.length === 0 && <tr><td colSpan={10} style={{ textAlign: "center", color: "var(--td)", padding: "22px 0", fontSize: 11 }}>Tidak ada pelanggan yang sesuai saringan.</td></tr>}
                {jawab.baris.map((b: BarisSegmen) => (
                  <tr key={b.id}>
                    <td><Link href={tautanKartuPelanggan(b, jawab.nomor_penuh)}>{b.nama}</Link></td>
                    <td style={{ whiteSpace: "nowrap" }}>{b.hp || "-"}</td>
                    <td style={{ color: b.berhak ? "#15803d" : b.stempel > 0 ? "#b45309" : "inherit", fontWeight: b.berhak ? 700 : 500 }}>{statusBaris(b)}</td>
                    <td style={{ textAlign: "center" }}>{b.stempel}/{jawab.ambang - 1}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{tgl(b.kartu_berakhir)}{b.hampir_kedaluwarsa && <span title="Kartu berakhir dalam 30 hari" style={{ color: "#b91c1c" }}> · segera</span>}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{tgl(b.terakhir_grooming)}</td>
                    <td>{b.cabang ?? "-"}</td>
                    <td>{LABEL_UNIT[b.unit]}</td>
                    <td style={{ textAlign: "center" }}>{b.anjing} / {b.kucing}</td>
                    <td style={{ textAlign: "right" }}>{rp(b.belanja_petshop_90 + b.belanja_klinik_90)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ListPagination path={dasar} query={query} total={jawab.total} pageInfo={pageInfo} lompat={false} />
          <details style={{ marginTop: 16 }}>
            <summary style={{ cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Per cabang (menurut cabang terakhir belanja)</summary>
            <div style={{ overflowX: "auto", marginTop: 8 }}>
              <table className="tbl" aria-label="Segmen per cabang" style={{ minWidth: 620 }}>
                <thead><tr><th>Cabang</th><th style={{ textAlign: "right" }}>Pelanggan aktif</th><th style={{ textAlign: "right" }}>Belum pernah grooming</th><th style={{ textAlign: "right" }}>%</th><th style={{ textAlign: "right" }}>Berhak gratis</th><th style={{ textAlign: "right" }}>Tinggal 1-3</th></tr></thead>
                <tbody>
                  {jawab.per_cabang.map((c) => (
                    <tr key={c.cabang_id}><td><Link href={tautanSegmen(dasar, { segmen: "belum_pernah", cabang: c.cabang_id })}>{c.cabang}</Link></td><td style={{ textAlign: "right" }}>{c.pelanggan_aktif}</td><td style={{ textAlign: "right" }}>{c.belum_pernah}</td><td style={{ textAlign: "right" }}>{pctTeks(c.pct_belum)}</td><td style={{ textAlign: "right" }}>{c.berhak}</td><td style={{ textAlign: "right" }}>{c.tinggal_1_sampai_3}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <p style={{ fontSize: 10.5, color: "var(--td)", marginTop: 12 }}>
            Belum pernah grooming = tidak ada nota grooming lunas (petshop/klinik) dan tidak ada di sheet impor. Pelanggan dicocokkan lewat nomor HP. Data hewan banyak yang belum terisi.
            Stempel/{jawab.ambang - 1} = grooming berbayar yang sudah terhitung; berhak gratis bila sudah {jawab.ambang - 1}; kartu berlaku {jawab.kedaluwarsa_hari} hari dari stempel pertama.
          </p>
        </>
      )}
    </>
  );
}
