// SALINAN HALAMAN /penjualan SEBELUM PERBAIKAN (origin/main 87cfeae2) — HANYA UNTUK UJI: oracle kode asli (mengunduh seluruh tabel lalu menjumlah di server).
// Jangan dipakai di produksi dan jangan diubah: uji emas menjalankan kode ini atas baris mentah yang sama dengan hasil fungsi database.
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { TileGrid } from "@/components/ModuleHome";
import { hariIniWIB, tanggalWIB } from "@/lib/tanggal";
import { isCompletedSale, type SaleCompletion } from "@/lib/sale-payment-reporting";

// ponytail: format rupiah helper
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

// ponytail: one() helper untuk nested Supabase relation (object atau array)
type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

async function semuaBaris<T>(ambil: (awal: number, akhir: number) => Promise<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const hasil: T[] = [];
  for (let awal = 0; ; awal += 1000) {
    const { data, error } = await ambil(awal, awal + 999);
    if (error) throw new Error(`Gagal memuat rekap penjualan: ${error.message}`);
    hasil.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return hasil;
  }
}

type SaleRow = SaleCompletion & {
  id: string; no_struk: string | null; void_reason: string | null;
  branch_id: string | null;
  total: number;
  created_at: string;
  channel: string | null;
  branches: { code: string; name: string } | { code: string; name: string }[] | null;
};

type SaleItemRow = {
  sale_id: string;
  nama: string;
  qty: number;
  harga: number;
};

type InvoiceRow = {
  id: string;
  total: number;
  paid_status: string;
  created_at: string;
  visits: Rel<{ branch_id: string | null; branches: Rel<{ name: string }> }>;
};

type InvoiceItemRow = { invoice_id: string; deskripsi: string; qty: number; harga: number };

export async function PenjualanPageLama({
  searchParams,
}: {
  searchParams: Promise<{ dari?: string; sampai?: string }>;
}) {
  const { dari, sampai } = await searchParams;
  const supabase = await createClient();
  const TODAY_STR = hariIniWIB();
  const MONTH_START = `${TODAY_STR.slice(0, 7)}-01`;
  const MONTH_END = TODAY_STR;

  // Ambil seluruh halaman; batas bawaan database 1000 baris tidak boleh memotong laporan diam-diam.
  const [salesRead, saleItemsAll, invoicesAll, invoiceItemsAll] = await Promise.all([
    semuaBaris<SaleRow>((awal, akhir) => supabase.from("sales")
      .select("id, no_struk, void_reason, branch_id, total, created_at, channel, payment_plan, payments_finalized_at, voided_at, branches(code, name)")
      .order("id").range(awal, akhir) as unknown as Promise<{ data: SaleRow[] | null; error: { message: string } | null }>),
    semuaBaris<SaleItemRow>((awal, akhir) => supabase.from("sale_items")
      .select("sale_id, nama, qty, harga").order("id").range(awal, akhir) as unknown as Promise<{ data: SaleItemRow[] | null; error: { message: string } | null }>),
    semuaBaris<InvoiceRow>((awal, akhir) => supabase.from("invoices")
      .select("id, total, paid_status, created_at, visits(branch_id, branches(name))")
      .is("voided_at", null).order("id").range(awal, akhir) as unknown as Promise<{ data: InvoiceRow[] | null; error: { message: string } | null }>),
    semuaBaris<InvoiceItemRow>((awal, akhir) => supabase.from("invoice_items")
      .select("invoice_id, deskripsi, qty, harga").order("id").range(awal, akhir) as unknown as Promise<{ data: InvoiceItemRow[] | null; error: { message: string } | null }>),
  ]);
  const salesAll = salesRead.filter(isCompletedSale);

  // filter periode (laporan Penjualan ala Accurate): berlaku ke seksi per cabang & per barang
  const dalamPeriode = (iso: string) => {
    const d = tanggalWIB(iso);
    if (dari && d < dari) return false;
    if (sampai && d > sampai) return false;
    return true;
  };
  const sales = salesAll.filter((s) => dalamPeriode(s.created_at));
  const salesIds = new Set(sales.map((s) => s.id));
  const saleItems = saleItemsAll.filter((si) => salesIds.has(si.sale_id));
  const invoices = invoicesAll.filter((inv) => dalamPeriode(inv.created_at));
  const invoiceIds = new Set(invoices.map((inv) => inv.id));
  const invoiceItems = invoiceItemsAll.filter((item) => invoiceIds.has(item.invoice_id));

  // channel null = POS retail (perilaku lama); channel terisi = order online.
  const salesPos = sales.filter((s) => !s.channel);
  const salesOnline = sales.filter((s) => !!s.channel);
  const onlineTotalOmzet = salesOnline.reduce((a, s) => a + Number(s.total), 0);

  // ponytail: helper cek tanggal dalam rentang string YYYY-MM-DD
  const inRange = (iso: string, start: string, end: string) => {
    const d = tanggalWIB(iso);
    return d >= start && d <= end;
  };

  // ponytail: agregat POS — kartu hari ini/bulan ini selalu dari semua data (tak ikut filter periode)
  const posHariIni = salesAll.filter((s) => inRange(s.created_at, TODAY_STR, TODAY_STR));
  const posBulanIni = salesAll.filter((s) => inRange(s.created_at, MONTH_START, MONTH_END));

  const posOmzetHariIni = posHariIni.reduce((a, s) => a + Number(s.total), 0);
  const posOmzetBulanIni = posBulanIni.reduce((a, s) => a + Number(s.total), 0);
  const posTotalOmzet = salesPos.reduce((a, s) => a + Number(s.total), 0);

  // ponytail: agregat Klinik (invoices lunas / DP dihitung — semua yg ada)
  const klinikHariIni = invoicesAll.filter((inv) => inRange(inv.created_at, TODAY_STR, TODAY_STR));
  const klinikBulanIni = invoicesAll.filter((inv) => inRange(inv.created_at, MONTH_START, MONTH_END));

  const klinikOmzetHariIni = klinikHariIni.reduce((a, inv) => a + Number(inv.total), 0);
  const klinikOmzetBulanIni = klinikBulanIni.reduce((a, inv) => a + Number(inv.total), 0);
  const klinikTotalOmzet = invoices.reduce((a, inv) => a + Number(inv.total), 0);

  // ponytail: kartu summary — kombinasi POS + Klinik
  const omzetHariIni = posOmzetHariIni + klinikOmzetHariIni;
  const omzetBulanIni = posOmzetBulanIni + klinikOmzetBulanIni;
  const totalTransaksi = salesPos.length + salesOnline.length + invoices.length;

  // Semua kanal memakai cabang asal transaksi, termasuk invoice klinik.
  type BranchStat = { name: string; omzet: number; trx: number };
  const branchMap = new Map<string, BranchStat>();
  for (const s of sales) {
    const br = one(s.branches as Rel<{ code: string; name: string }>);
    const key = s.branch_id ?? "__unknown__";
    const name = br?.name ?? "Cabang tidak diketahui";
    const prev = branchMap.get(key) ?? { name, omzet: 0, trx: 0 };
    branchMap.set(key, { name, omzet: prev.omzet + Number(s.total), trx: prev.trx + 1 });
  }
  for (const inv of invoices) {
    const visit = one(inv.visits);
    const key = visit?.branch_id ?? "__unknown__";
    const name = one(visit?.branches ?? null)?.name ?? "Cabang tidak diketahui";
    const prev = branchMap.get(key) ?? { name, omzet: 0, trx: 0 };
    branchMap.set(key, { name, omzet: prev.omzet + Number(inv.total), trx: prev.trx + 1 });
  }
  const branchStats = Array.from(branchMap.values()).sort((a, b) => b.omzet - a.omzet);

  // ponytail: Seksi 03 — produk terlaris dari sale_items
  type ProdStat = { nama: string; qty: number; omzet: number };
  const prodMap = new Map<string, ProdStat>();
  for (const si of saleItems) {
    const prev = prodMap.get(si.nama) ?? { nama: si.nama, qty: 0, omzet: 0 };
    prodMap.set(si.nama, {
      nama: si.nama,
      qty: prev.qty + Number(si.qty),
      omzet: prev.omzet + Number(si.qty) * Number(si.harga),
    });
  }
  for (const item of invoiceItems) {
    const nama = item.deskripsi;
    const prev = prodMap.get(nama) ?? { nama, qty: 0, omzet: 0 };
    prodMap.set(nama, {
      nama,
      qty: prev.qty + Number(item.qty),
      omzet: prev.omzet + Number(item.qty) * Number(item.harga),
    });
  }
  // laporan "Penjualan per Barang" ala Accurate: urut omzet, 20 teratas
  const topProduk = Array.from(prodMap.values())
    .sort((a, b) => b.omzet - a.omzet)
    .slice(0, 20);

  return (
    <>
      {salesRead.some(s => s.voided_at) && <details className="crm-sec"><summary>Riwayat penjualan dibatalkan</summary>
        {salesRead.filter(s => s.voided_at).map(s => <div key={s.id}><Link href={`/penjualan/${s.id}`}>{s.no_struk ?? "Penjualan"}</Link> · Dibatalkan · {s.void_reason}</div>)}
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
              <td style={{ textAlign: "right" }}>{salesPos.length.toLocaleString("id-ID")}</td>
              <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(posTotalOmzet)}</td>
            </tr>
            <tr>
              <td>
                <span className="bge" style={{ marginRight: 6, background: "#fff1eb", color: "#ea580c" }}>Online</span>
                Marketplace &amp; WA
              </td>
              <td style={{ textAlign: "right" }}>{salesOnline.length.toLocaleString("id-ID")}</td>
              <td style={{ textAlign: "right", fontWeight: 600 }}>{rp(onlineTotalOmzet)}</td>
            </tr>
            <tr>
              <td>
                <span className="bge b" style={{ marginRight: 6 }}>Klinik</span>
                Invoice Medis
              </td>
              <td style={{ textAlign: "right" }}>{invoices.length.toLocaleString("id-ID")}</td>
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
        {salesPos.length === 0 && salesOnline.length === 0 && invoices.length === 0 && (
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
                  <tr key={b.name}>
                    <td style={{ color: "var(--td)", fontSize: 11 }}>{i + 1}</td>
                    <td style={{ fontWeight: 500 }}>{b.name}</td>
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
