import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { BackLink } from "@/components/BackLink";
import { muatTransitTertahan, umurTransit, type TransitTertahan } from "@/lib/transit-tertahan";

const fmtDt = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtQty = (n: number | null) => (n === null ? "" : ` × ${n.toLocaleString("id-ID", { maximumFractionDigits: 4 })}`);

/** Barang transit > 1 hari belum diterima (permintaan Aldi, 14 Des 2026). */
export default async function TransitTertahanPage() {
  const supabase = await createClient();
  let rows: TransitTertahan[] = [];
  let galat = "";
  try {
    rows = await muatTransitTertahan(supabase);
  } catch (error) {
    console.error("[transit-tertahan]", error);
    galat = "Daftar barang transit belum dapat dimuat. Muat ulang halaman ini.";
  }

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <BackLink href="/pos/pemindahan" className="back-btn">
          <i className="ti ti-arrow-left" /> Pemindahan Barang
        </BackLink>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Transit Tertahan</span>
      </div>

      <div className="crm-sec">
        <SecHeader
          num="01"
          title="BARANG TRANSIT LEBIH DARI 1 HARI"
          desc="Kiriman yang sudah keluar dari gudang asal tetapi lebih dari 24 jam belum diterima. Paling lama di atas."
        />
        {galat && <div role="alert" className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>{galat}</div>}
        {!galat && rows.length === 0 && (
          <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
            <i className="ti ti-circle-check" /> Tidak ada barang transit yang tertahan lebih dari 1 hari.
          </div>
        )}
        {rows.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 1000 }}>
              <thead>
                <tr>
                  <th>Nomor #</th>
                  <th>Jenis</th>
                  <th>Dikirim</th>
                  <th>Lama transit</th>
                  <th>Dari</th>
                  <th>Ke</th>
                  <th>Barang</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 500, fontSize: 11.5 }}>
                      <Link href={r.href} style={{ color: "var(--ac)" }}>{r.nomor}</Link>
                    </td>
                    <td style={{ fontSize: 11.5 }}>{r.jenis} barang</td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDt(r.dikirimPada)}</td>
                    <td style={{ fontSize: 11.5, fontWeight: 500, color: r.jam >= 72 ? "#b91c1c" : "#b45309" }}>{umurTransit(r.jam)}</td>
                    <td style={{ fontSize: 11.5 }}>{r.asal}</td>
                    <td style={{ fontSize: 11.5 }}>{r.tujuan}</td>
                    <td style={{ fontSize: 11 }}>
                      {r.barang.length === 0 ? "—" : r.barang.slice(0, 5).map((b, i) => <div key={i}>{b.nama}{fmtQty(b.qty)}</div>)}
                      {r.barang.length > 5 && <div style={{ color: "var(--tm)" }}>+{r.barang.length - 5} barang lain</div>}
                    </td>
                    <td><span className="bge o">{r.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
