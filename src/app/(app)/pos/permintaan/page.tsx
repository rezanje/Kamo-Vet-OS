import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { updateRequestStatus } from "./actions";
import { bisaCetakSuratJalan } from "@/lib/surat-jalan";
import { muatTransitTertahan, TRANSIT_TERTAHAN_PATH } from "@/lib/transit-tertahan";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

const STATUS_BADGE: Record<string, string> = {
  "Menunggu Persetujuan": "o",
  Disetujui: "b",
  Dikirim: "b",
  Selesai: "g",
  Ditolak: "r",
};

type Req = {
  id: string;
  no_request: string | null;
  status: string;
  priority?: string;
  created_at: string;
  branches: Rel<{ code: string; name: string }>;
  warehouses: Rel<{ code: string; name: string }>;
  stock_request_items: { id: string }[] | null;
};

const fmtDt = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function PermintaanPage({
  searchParams,
}: {
  searchParams: Promise<{ success?: string; error?: string }>;
}) {
  const { success, error } = await searchParams;
  const supabase = await createClient();

  const [{ data }, tertahan] = await Promise.all([
    supabase
      .from("stock_requests")
      .select("id, no_request, status, priority, created_at, branches(code, name), warehouses!stock_requests_to_warehouse_id_fkey(code, name), stock_request_items(id)")
      .order("created_at", { ascending: false }),
    // Peringatan transit > 1 hari (permintaan Aldi 14 Des 2026); galat baca tidak menjatuhkan halaman.
    muatTransitTertahan(supabase).then(rows => rows.filter(r => r.jenis === "Permintaan"), () => null),
  ]);

  const reqs = (data ?? []) as unknown as Req[];

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pos" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Permintaan Barang</span>
      </div>

      {tertahan && tertahan.length > 0 && (
        <div role="status" className="p2ban" style={{ background: "#fff7ed", border: ".5px solid #fdba74", color: "#b45309" }}>
          <i className="ti ti-truck-delivery" /> {tertahan.length} permintaan sudah dikirim lebih dari 1 hari tapi belum diterima.{" "}
          <Link href={TRANSIT_TERTAHAN_PATH} style={{ color: "#b45309", fontWeight: 600 }}>Lihat rinciannya →</Link>
        </div>
      )}

      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Permintaan barang berhasil dibuat.
        </div>
      )}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      <div className="crm-sec">
        <SecHeader
          num="01"
          title="PERMINTAAN BARANG"
          desc="Permintaan stok antar cabang & gudang (PRD §2.4)."
          action={
            <Link href="/pos/permintaan/baru" className="btn-acc" style={{ textDecoration: "none" }}>
              + Buat permintaan
            </Link>
          }
        />

        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 820 }}>
            <thead>
              <tr>
                <th>No. Request</th>
                <th>Tanggal</th>
                <th>Dari Cabang</th>
                <th>Ke Gudang</th>
                <th style={{ textAlign: "center" }}>Item</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {reqs.map((r) => {
                const br = one(r.branches);
                const wh = one(r.warehouses);
                const itemCount = r.stock_request_items?.length ?? 0;
                return (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 500, fontSize: 11.5 }}>
                      <Link href={`/pos/permintaan/${r.id}`} style={{ color: "var(--ac)" }}>{r.no_request ?? "—"}</Link>
                      {r.priority === "tinggi" && <span className="bge r" style={{ marginLeft: 6 }}>Tinggi</span>}
                    </td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDt(r.created_at)}</td>
                    <td style={{ fontSize: 11.5 }}>{br?.name ?? "—"}</td>
                    <td style={{ fontSize: 11.5 }}>{wh?.name ?? "—"}</td>
                    <td style={{ textAlign: "center", fontSize: 11.5 }}>{itemCount}</td>
                    <td><span className={`bge ${STATUS_BADGE[r.status] ?? "x"}`}>{r.status}</span></td>
                    <td>
                      <div style={{ display: "flex", gap: 5 }}>
                        {r.status === "Menunggu Persetujuan" && (
                          <>
                            {/* Persetujuan lewat halaman detail: qty kirim bisa disesuaikan dulu. */}
                            <Link href={`/pos/permintaan/${r.id}`} className="btn-acc" style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none" }}>
                              Tinjau &amp; setujui
                            </Link>
                            <form action={updateRequestStatus}>
                              <input type="hidden" name="id" value={r.id} />
                              <input type="hidden" name="status" value="Ditolak" />
                              <button type="submit" className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5, color: "#b91c1c" }}>Tolak</button>
                            </form>
                          </>
                        )}
                        {/* "Tandai Dikirim" sekali tekan dihapus: sejak Okt 2026 pengiriman
                            mengeluarkan stok gudang beneran, jadi jumlah per barang harus
                            ditetapkan dulu di halaman detail — di situ stok gudang terlihat
                            dan kekurangannya ditolak sebelum barang dianggap jalan. */}
                        {r.status === "Disetujui" && (
                          <Link href={`/pos/permintaan/${r.id}`} className="btn-acc" style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none" }}>
                            <i className="ti ti-truck-delivery" /> Siapkan &amp; kirim
                          </Link>
                        )}
                        {/* "Selesai" TIDAK bisa ditekan dari sini. Dulu bisa, dan itu cuma
                            mengganti label: stok DC tidak berkurang, stok cabang tidak
                            bertambah. Yang menutup permintaan adalah dokumen penerimaan
                            di cabang penerima — di situ qty yang benar-benar sampai dicatat
                            dan stoknya baru berpindah. */}
                        {r.status === "Dikirim" && (
                          <span style={{ fontSize: 10.5, color: "var(--tm)", alignSelf: "center" }}>
                            <i className="ti ti-clock" /> Menunggu cabang menerima
                          </span>
                        )}
                        {/* Surat jalan gudang → toko: hanya setelah stok benar-benar keluar. */}
                        {bisaCetakSuratJalan(r.status) && (
                          <Link href={`/pos/permintaan/${r.id}/surat-jalan`} className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none" }}>
                            <i className="ti ti-printer" /> Surat jalan
                          </Link>
                        )}
                        {r.status === "Ditolak" && (
                          <span style={{ fontSize: 10.5, color: "var(--td)" }}>—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {reqs.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                    Belum ada permintaan barang.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
