import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { TileGrid } from "@/components/ModuleHome";
import { hariIniWIB } from "@/lib/tanggal";
import {
  BATAS_BATAL, FUNGSI_PENJUALAN, bacaPenjualanRingkasan, bacaTanggalFilter, type PenjualanRingkasan,
} from "@/lib/penjualan-ringkasan";

// ponytail: format rupiah helper
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

// Seluruh penjumlahan (kartu, per channel, per cabang, per barang) dikerjakan database lewat satu fungsi baca-saja
// (public.penjualan_ringkasan, hak baca = RLS halaman lama). Halaman tidak lagi mengunduh seluruh tabel penjualan.
export default async function PenjualanPage({
  searchParams,
}: {
  searchParams: Promise<{ dari?: string; sampai?: string }>;
}) {
  const sp = await searchParams;
  const dari = bacaTanggalFilter(sp.dari);
  const sampai = bacaTanggalFilter(sp.sampai);
  const supabase = await createClient();
  const TODAY_STR = hariIniWIB();
  const MONTH_START = `${TODAY_STR.slice(0, 7)}-01`;

  let ringkasan: PenjualanRingkasan | null = null;
  let galat = "";
  try {
    const { data, error } = await supabase.rpc(FUNGSI_PENJUALAN, {
      p_dari: dari || null, p_sampai: sampai || null, p_hari_ini: TODAY_STR,
    });
    if (error) throw new Error(error.message);
    ringkasan = bacaPenjualanRingkasan(data);
  } catch (e) {
    galat = e instanceof Error ? e.message : "Gagal memuat rekap penjualan.";
  }

  const salesPos = ringkasan?.pos ?? { trx: 0, omzet: 0 };
  const salesOnline = ringkasan?.online ?? { trx: 0, omzet: 0 };
  const klinik = ringkasan?.klinik ?? { trx: 0, omzet: 0 };
  const posTotalOmzet = salesPos.omzet;
  const onlineTotalOmzet = salesOnline.omzet;
  const klinikTotalOmzet = klinik.omzet;

  // ponytail: kartu summary — kombinasi POS + Klinik (hari ini / bulan ini tak ikut filter periode)
  const omzetHariIni = (ringkasan?.kartu.posHariIni ?? 0) + (ringkasan?.kartu.klinikHariIni ?? 0);
  const omzetBulanIni = (ringkasan?.kartu.posBulanIni ?? 0) + (ringkasan?.kartu.klinikBulanIni ?? 0);
  const totalTransaksi = salesPos.trx + salesOnline.trx + klinik.trx;
  const branchStats = ringkasan?.cabang ?? [];
  const topProduk = ringkasan?.barang ?? [];
  const batal = ringkasan?.batal ?? [];
  const batalJumlah = ringkasan?.batalJumlah ?? 0;

  return (
    <>
      {batalJumlah > 0 && <details className="crm-sec"><summary>Riwayat penjualan dibatalkan</summary>
        {batal.map(s => <div key={s.id}><Link href={`/penjualan/${s.id}`}>{s.noStruk ?? "Penjualan"}</Link> · Dibatalkan · {s.alasan}</div>)}
        {batalJumlah > BATAS_BATAL && <div style={{ fontSize: 11, color: "var(--td)", marginTop: 4 }}>Menampilkan {BATAS_BATAL} pembatalan terbaru dari {batalJumlah.toLocaleString("id-ID")}.</div>}
      </details>}
      {/* ponytail: judul halaman tanpa back-link (ini root /penjualan) */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: "#141413" }}>Rekap Penjualan</div>
        <div style={{ fontSize: 11, color: "var(--td)", marginTop: 3 }}>
          Gabungan omzet POS, Online &amp; Klinik · data real-time
        </div>
      </div>

      {/* Menu modul — dashboard rekap ini menggantikan tile-grid lama, jadi
          submenu (Retur Penjualan, Penjualan Online, dst) ikut ditaruh di sini. */}
      <div style={{ marginBottom: 18 }}>
        <TileGrid moduleId="penjualan" />
      </div>

      {galat && (
        <div className="card" role="alert" style={{ padding: "13px 15px", marginBottom: 18, borderLeft: "3px solid var(--rd, #c0392b)" }}>
          <div style={{ fontWeight: 700, fontSize: 12.5 }}>Rekap penjualan belum berhasil dimuat.</div>
          <div style={{ fontSize: 11.5, color: "var(--td)", marginTop: 4 }}>
            Server sedang sibuk atau hasil rekap tidak lengkap. Muat ulang halaman beberapa saat lagi; menu di atas tetap bisa dipakai. ({galat})
          </div>
        </div>
      )}

      {/* Kartu summary */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, marginBottom: 18 }}>
        <StatCard label="Omzet Hari Ini" value={rp(omzetHariIni)} sub={TODAY_STR} accent />
        <StatCard label="Omzet Bulan Ini" value={rp(omzetBulanIni)} sub={MONTH_START.slice(0, 7)} />
        <StatCard label="Total Transaksi" value={String(totalTransaksi)} sub={dari || sampai ? "POS + Online + Klinik (periode terpilih)" : "POS + Online + Klinik (semua)"} />
      </div>

      {/* Filter periode — berlaku ke seksi 01–03 (laporan Penjualan ala Accurate) */}
      <form method="get" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 14 }}>
        <div>
          <label className="flab">Dari tanggal</label>
          <input className="fi" type="date" name="dari" defaultValue={dari ?? ""} style={{ width: 140 }} />
        </div>
        <div>
          <label className="flab">Sampai tanggal</label>
          <input className="fi" type="date" name="sampai" defaultValue={sampai ?? ""} style={{ width: 140 }} />
        </div>
        <button type="submit" className="btn-def" style={{ padding: "7px 14px", fontSize: 11 }}>
          <i className="ti ti-filter" /> Terapkan
        </button>
        {(dari || sampai) && (
          <Link href="/penjualan" className="btn-def" style={{ padding: "7px 14px", fontSize: 11, textDecoration: "none" }}>Reset</Link>
        )}
      </form>

      {/* Seksi 01 — Ringkasan per channel */}
      <div className="crm-sec">
        <SecHeader
          num="01"
          title="RINGKASAN PENJUALAN"
          desc={dari || sampai ? `Perbandingan omzet POS, Online, dan Klinik, periode ${dari || "awal"} s/d ${sampai || "sekarang"}.` : "Perbandingan omzet POS retail, Online, dan Klinik (seluruh periode)."}
          action={
            <Link href="/laporan/penjualan-rinci" className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none" }}>
              <i className="ti ti-list-details" /> Lihat per transaksi
            </Link>
          }
        />
        <table className="tbl" style={{ width: "100%" }}>
          <thead>
            <tr>
              <th>Channel</th>
              <th style={{ textAlign: "right" }}>Jumlah Transaksi</th>
              <th style={{ textAlign: "right" }}>Omzet</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <span className="bge g" style={{ marginRight: 6 }}>POS</span>
                Penjualan Retail
              </td>
              <td style={{ textAlign: "right" }}>{salesPos.trx.toLocaleString("id-ID")}</td>
              <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(posTotalOmzet)}</td>
            </tr>
            <tr>
              <td>
                <span className="bge" style={{ marginRight: 6, background: "#fff1eb", color: "#ea580c" }}>Online</span>
                Marketplace &amp; WA
              </td>
              <td style={{ textAlign: "right" }}>{salesOnline.trx.toLocaleString("id-ID")}</td>
              <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(onlineTotalOmzet)}</td>
            </tr>
            <tr>
              <td>
                <span className="bge b" style={{ marginRight: 6 }}>Klinik</span>
                Invoice Medis
              </td>
              <td style={{ textAlign: "right" }}>{klinik.trx.toLocaleString("id-ID")}</td>
              <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(klinikTotalOmzet)}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td style={{ fontWeight: 700 }}>Total Gabungan</td>
              <td style={{ textAlign: "right", fontWeight: 700 }}>{totalTransaksi.toLocaleString("id-ID")}</td>
              <td style={{ textAlign: "right", fontWeight: 800, fontSize: 14, color: "var(--acc)" }}>
                {rp(posTotalOmzet + onlineTotalOmzet + klinikTotalOmzet)}
              </td>
            </tr>
          </tfoot>
        </table>
        {!galat && salesPos.trx === 0 && salesOnline.trx === 0 && klinik.trx === 0 && (
          <div style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 12 }}>
            Belum ada data penjualan.
          </div>
        )}
      </div>

      {/* Seksi 02 — Penjualan per cabang */}
      <div className="crm-sec">
        <SecHeader
          num="02"
          title="PENJUALAN PER CABANG"
          desc="Gabungan penjualan retail, online, dan klinik per cabang."
        />
        {branchStats.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 12 }}>
            Belum ada data penjualan per cabang.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Cabang</th>
                  <th style={{ textAlign: "right" }}>Transaksi</th>
                  <th style={{ textAlign: "right" }}>Omzet</th>
                </tr>
              </thead>
              <tbody>
                {branchStats.map((b, i) => (
                  <tr key={b.kunci}>
                    <td style={{ color: "var(--td)", fontSize: 11 }}>{i + 1}</td>
                    <td style={{ fontWeight: 500 }}>{b.nama}</td>
                    <td style={{ textAlign: "right", fontSize: 12 }}>{b.trx.toLocaleString("id-ID")}</td>
                    <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(b.omzet)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Seksi 03 — Produk terlaris */}
      <div className="crm-sec">
        <SecHeader
          num="03"
          title="PENJUALAN PER BARANG"
          desc="20 barang dan layanan omzet terbesar dari retail, online, dan klinik. Nilai per baris sebelum diskon, sehingga dapat berbeda dari omzet bersih di atas. Ikut filter periode."
        />
        {topProduk.length === 0 ? (
          <div style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 12 }}>
            Belum ada item penjualan tercatat.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Nama Produk</th>
                  <th style={{ textAlign: "right" }}>Qty Terjual</th>
                  <th style={{ textAlign: "right" }}>Omzet</th>
                </tr>
              </thead>
              <tbody>
                {topProduk.map((p, i) => (
                  <tr key={p.nama}>
                    <td style={{ color: "var(--td)", fontSize: 11 }}>{i + 1}</td>
                    <td style={{ fontWeight: 500 }}>{p.nama}</td>
                    <td style={{ textAlign: "right", fontSize: 12 }}>
                      {p.qty.toLocaleString("id-ID")}
                    </td>
                    <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(p.omzet)}</td>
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

// ponytail: kartu statistik ringkas
function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className="card" style={{ padding: "13px 15px" }}>
      <div style={{ fontSize: 9.5, color: "var(--tm)", letterSpacing: ".04em" }}>{label}</div>
      <div
        style={{
          fontSize: 17,
          fontWeight: 800,
          color: accent ? "var(--acc)" : "#141413",
          marginTop: 4,
          lineHeight: 1.1,
        }}
      >
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: 9, color: "var(--td)", marginTop: 3 }}>{sub}</div>
      )}
    </div>
  );
}
