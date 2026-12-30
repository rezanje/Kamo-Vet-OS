import Link from "next/link";
import { ListLoadFailure } from "@/components/ListPagination";
import { SecHeader } from "@/components/SecHeader";
import {
  BOM_PATH, BOM_PENGATURAN_PATH, bomBolehCatat, fmtJumlah, hariIniWib, rupiah, type BomDokumen,
} from "@/lib/bahan-operasional-medis";
import { LAPORAN_BOM_PATH } from "@/lib/bahan-operasional-medis-laporan";
import { loadBomBarang, loadBomContext, loadBomRiwayat, loadBomSetelan } from "@/lib/bahan-operasional-medis-server";
import { periksaAksesStok } from "@/lib/stok-analisis-server";
import { BatalBom } from "./BatalBom";
import { BomForm } from "./BomForm";

const fmtWaktu = (v: string) => new Date(v).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default async function BahanOperasionalMedisPage({ searchParams }: { searchParams: Promise<{ cabang?: string }> }) {
  const { cabang } = await searchParams;
  const hariIni = hariIniWib();
  let ctx, data, setelan, riwayat: BomDokumen[] = [], bolehLaporan = false;
  try {
    ctx = await loadBomContext(cabang);
    if (ctx.branch) {
      const sejak = new Date(hariIni + "T00:00:00Z"); sejak.setUTCDate(sejak.getUTCDate() - 30);
      // Tautan ke Laporan hanya bila akun ini memang boleh membukanya (Akses Grup); gagal = tautan tidak tampil.
      [data, setelan, riwayat, bolehLaporan] = await Promise.all([
        loadBomBarang(ctx.supabase, ctx.branch.id), loadBomSetelan(ctx.supabase), loadBomRiwayat(ctx.supabase, ctx.branch.id, sejak.toISOString().slice(0, 10)),
        periksaAksesStok(ctx.supabase, LAPORAN_BOM_PATH).then((a) => a.ok, () => false),
      ]);
    }
  } catch (error) {
    return <ListLoadFailure error={error} label="Bahan operasional medis" />;
  }
  const { branches, branch, role } = ctx;
  const owner = role === "OWNER";
  // Layar ini boleh DIBUKA lewat hak Klinik, tetapi mencatat hanya Owner + peran yang dicentang di Pengaturan (database menolak selain itu).
  const bolehCatat = bomBolehCatat(role, setelan);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11, flexWrap: "wrap" }}>
        <Link href="/klinik" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Bahan Operasional Medis</span>
        <span style={{ marginLeft: "auto", display: "flex", gap: 6, flexWrap: "wrap" }}>
          {branches.length > 1 && branches.map(b => (
            <Link key={b.id} href={`${BOM_PATH}?cabang=${b.id}`} className={b.id === branch?.id ? "btn-acc" : "btn-def"} style={{ textDecoration: "none", padding: "4px 12px", fontSize: 10.5 }}>{b.name}</Link>
          ))}
          {branches.length === 1 && branch && <span className="bge g"><i className="ti ti-building-store" /> {branch.name}</span>}
          {bolehLaporan && <Link href={LAPORAN_BOM_PATH} className="btn-def" data-tautan-laporan-bom style={{ textDecoration: "none", padding: "4px 12px", fontSize: 10.5 }}><i className="ti ti-report" /> Laporan</Link>}
          {owner && <Link href={BOM_PENGATURAN_PATH} className="btn-def" style={{ textDecoration: "none", padding: "4px 12px", fontSize: 10.5 }}><i className="ti ti-settings" /> Pengaturan</Link>}
        </span>
      </div>

      {!branch || !data ? (
        <div className="crm-sec" style={{ textAlign: "center", color: "var(--td)", fontSize: 12, padding: "24px 0" }}>Akun ini belum punya cabang yang bisa dibuka.</div>
      ) : (
        <>
          {!owner && !bolehCatat && (
            <div className="p2ban" role="status" data-testid="bom-baca-saja" style={{ background: "#eff6ff", border: ".5px solid #bfdbfe", color: "#1e40af" }}>
              <i className="ti ti-lock" /> Akun ini tidak diizinkan mencatat bahan operasional medis (peran belum dicentang Owner di Pengaturan{setelan && !setelan.aktif ? ", atau fitur belum diaktifkan" : ""}). Layar ini hanya untuk dilihat; hubungi Owner bila perlu akses mencatat.
            </div>
          )}
          {bolehCatat && setelan && !setelan.aktif && (
            <div className="p2ban" role="status" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
              <i className="ti ti-player-pause" /> Fitur belum diaktifkan Owner{owner ? " (Pengaturan)" : ""}. Pencatatan akan ditolak sampai diaktifkan.
            </div>
          )}
          <div className="crm-sec">
            <SecHeader num="01" title="CATAT PEMAKAIAN"
              desc="Untuk sarung tangan, spuit, alkohol, kapas, dan bahan lain yang dipakai untuk banyak pasien (bukan satu tindakan). Satu simpan boleh memuat banyak barang, misalnya rekap akhir hari. Stok masuk tetap lewat pembelian atau pemindahan." />
            {bolehCatat ? <BomForm gudang={data.gudang} barang={data.barang} stok={data.stok} hariIni={hariIni} mundurHari={setelan?.mundur_hari ?? 1} owner={owner} /> : <p style={{ fontSize: 12, color: "var(--td)" }}>Pencatatan dinonaktifkan untuk akun ini.</p>}
          </div>

          <div className="crm-sec">
            <SecHeader num="02" title="RIWAYAT 30 HARI" desc="Dokumen yang dibatalkan tetap tampil (dicoret) dengan alasan dan nama pembatalnya." />
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 720 }}>
                <thead><tr><th>No. dokumen</th><th>Tanggal</th><th>Barang</th><th style={{ textAlign: "right" }}>Biaya</th><th>Dicatat</th>{owner && <th />}</tr></thead>
                <tbody>
                  {riwayat.map(d => (
                    <tr key={d.id} style={d.status === "batal" ? { opacity: 0.6 } : undefined}>
                      <td style={{ fontWeight: 500, fontSize: 11.5, textDecoration: d.status === "batal" ? "line-through" : undefined }}>{d.no_dok}</td>
                      <td style={{ fontSize: 11.5 }}>{d.tanggal}</td>
                      <td style={{ fontSize: 11 }}>
                        {d.lines.map(l => <div key={l.item_id}>{l.nama} · {fmtJumlah(l.qty)} {l.satuan}</div>)}
                        {d.catatan && <div style={{ color: "var(--tm)" }}>“{d.catatan}”</div>}
                        {d.status === "batal" && <div style={{ color: "#b91c1c" }}>Dibatalkan oleh {d.batal_nama}: {d.batal_alasan}</div>}
                      </td>
                      <td style={{ textAlign: "right", fontSize: 11.5 }}>{rupiah(d.total_nilai)}</td>
                      <td style={{ fontSize: 11, color: "var(--tm)" }}>{d.dibuat_nama}<br />{fmtWaktu(d.created_at)}</td>
                      {owner && <td>{d.status === "aktif" ? <BatalBom docId={d.id} noDok={d.no_dok} /> : null}</td>}
                    </tr>
                  ))}
                  {riwayat.length === 0 && <tr><td colSpan={owner ? 6 : 5} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>Belum ada pencatatan 30 hari terakhir.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
