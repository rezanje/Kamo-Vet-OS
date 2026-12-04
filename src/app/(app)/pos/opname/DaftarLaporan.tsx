import Link from "next/link";
import { SecHeader } from "@/components/SecHeader";
import type { SupabaseClient } from "@supabase/supabase-js";
import { angka, parseDaftar, rupiah, PESAN_LAPORAN_UMUM, type LaporanDaftarBaris } from "@/lib/opname-laporan";

const fmtD = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

export type DaftarLaporanData = { total: number; baris: LaporanDaftarBaris[] } | "gagal" | null;

/**
 * Muat daftar laporan (hanya laporan; kolom nilai hanya bila database mengirim). null = tidak ada bagian ini (fungsi belum terpasang di database);
 * "gagal" = tidak dapat dimuat (ditampilkan terus terang, tidak disembunyikan). Dipanggil dari halaman (bukan komponen async) supaya halaman tetap bisa dirender sinkron.
 */
export async function muatDaftarLaporan(supabase: Pick<SupabaseClient, "rpc">): Promise<DaftarLaporanData> {
  try {
    const { data, error } = await supabase.rpc("daftar_opname_laporan", { p_warehouse: null, p_limit: 50, p_offset: 0 });
    if (error && (error.code === "PGRST202" || error.code === "42883")) return null;
    return (error ? null : parseDaftar(data)) ?? "gagal";
  } catch { return "gagal"; }
}

export function DaftarLaporan({ data }: { data: DaftarLaporanData }) {
  if (data === null) return null;
  if (data === "gagal") return (
    <div className="p2ban" role="alert" data-daftar-laporan-gagal style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
      <i className="ti ti-alert-circle" /> {PESAN_LAPORAN_UMUM}
    </div>
  );
  const daftar = data;
  if (daftar.total === 0) return null;
  const nilai = daftar.baris.some((b) => b.ringkasan_nilai !== undefined);
  return (
    <div className="crm-sec" data-daftar-laporan>
      <SecHeader num="02" title="LAPORAN SO SEBAGIAN" desc="Hanya laporan: stok dan jurnal tidak berubah. Hanya Owner yang dapat mengubah atau membatalkan laporan." />
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ minWidth: nilai ? 900 : 680 }}>
          <thead>
            <tr>
              <th>Nomor bukti</th><th>Perintah</th><th>Tanggal</th><th>Gudang</th><th style={{ textAlign: "right" }}>Barang</th>
              <th style={{ textAlign: "right" }}>Kurang</th><th style={{ textAlign: "right" }}>Lebih</th>
              {nilai && <th style={{ textAlign: "right" }}>Neto modal</th>}
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {daftar.baris.map((b) => (
              <tr key={b.laporan_id}>
                <td style={{ fontWeight: 500, fontSize: 11.5 }}><Link href={`/pos/opname/${b.order_id}`} style={{ color: "var(--ac)" }}>{b.no_bukti}</Link>{b.revisi_terakhir > 1 ? <span style={{ fontSize: 10, color: "var(--tm)" }}> · rev {b.revisi_terakhir}</span> : null}</td>
                <td style={{ fontSize: 11 }}>{b.no_opname}</td>
                <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtD(b.tanggal)}</td>
                <td style={{ fontSize: 11.5 }}>{b.gudang ?? "—"}</td>
                <td style={{ textAlign: "right" }}>{b.ringkasan.jumlah_dihitung}/{b.ringkasan.jumlah_barang}</td>
                <td style={{ textAlign: "right", color: "#b91c1c" }}>{b.ringkasan.jumlah_minus} · {angka(b.ringkasan.qty_minus)}</td>
                <td style={{ textAlign: "right", color: "#15803d" }}>{b.ringkasan.jumlah_plus} · {angka(b.ringkasan.qty_plus)}</td>
                {nilai && <td style={{ textAlign: "right" }}>{b.ringkasan_nilai ? rupiah(b.ringkasan_nilai.hpp_neto) : "—"}</td>}
                <td><span className={`bge ${b.status === "batal" ? "r" : "g"}`}>{b.status === "batal" ? "Batal" : "Aktif"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {daftar.total > daftar.baris.length && <div style={{ fontSize: 10.5, color: "var(--tm)", marginTop: 6 }}>Menampilkan {daftar.baris.length} laporan terbaru dari {daftar.total}.</div>}
    </div>
  );
}
