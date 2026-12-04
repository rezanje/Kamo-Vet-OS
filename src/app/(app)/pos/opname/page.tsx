import { readListPage } from "@/lib/checked-list";
import { ListPagination, ListLoadFailure } from "@/components/ListPagination";
import { opnameWarehouseIds } from "@/lib/opname-cancellation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { DaftarLaporan, muatDaftarLaporan } from "./DaftarLaporan";
import { dikerjakanOleh, ringkasPetugas } from "@/lib/opname-petugas";

type Row = {
  id: string;
  no_opname: string;
  tanggal_mulai: string;
  penanggung_jawab: string;
  dikerjakan_oleh: string | null;
  keterangan: string | null;
  status: string;
  warehouses: { name: string } | null;
  opname_results: { no_hasil: string }[] | null;
  /** Kosong / null = opname penuh; berisi = lingkup barang opname parsial. */
  opname_order_items: { item_id: string }[] | null;
};

const fmtD = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

export default async function OpnamePage({
  searchParams,
}: {
  searchParams: Promise<{ success?: string; error?: string; status?: string; hal?: string }>;
}) {
  const { success, error, status, hal } = await searchParams;
  const supabase = await createClient();

  const {data:{user}} = await supabase.auth.getUser();
  let history;
  try {
    const warehouses = user ? await opnameWarehouseIds(supabase, user.id) : [];
    history = await readListPage<Row>(async (from, to) => {
      let query = supabase.from("opname_orders")
        .select("id, no_opname, tanggal_mulai, penanggung_jawab, dikerjakan_oleh, keterangan, status, warehouses(name), opname_results(no_hasil), opname_order_items(item_id)", { count: "exact" })
        .in("warehouse_id", warehouses)
        .order("created_at", { ascending: false }).order("id");
      if (["Terbuka", "Selesai", "Batal"].includes(status ?? "")) query = query.eq("status", status);
      else if (status !== "semua") query = query.neq("status", "Batal");
      const response = await query.range(from, to);
      return { ...response, data: response.data as unknown as Row[] | null };
    }, "Riwayat stok opname", hal);
  } catch (loadError) {
    return <ListLoadFailure error={loadError} label="Riwayat stok opname" />;
  }
  const { rows, count, pageInfo } = history;
  const laporanDaftar = await muatDaftarLaporan(supabase);
  // Nama petugas akun per SO (satu panggilan untuk satu halaman). Gagal baca = kosong: kolom jatuh ke teks bebas lama.
  const petugasPerSo = await ringkasPetugas(supabase, rows.map((r) => r.id));

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pos" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Stok Opname</span>
      </div>

      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success}
        </div>
      )}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      <div className="crm-sec">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
          <SecHeader
            num="01"
            title="PERINTAH STOK OPNAME"
            desc="Gudang klinik & gudang DC: buat perintah lalu hitung langsung di sini. Gudang toko dihitung dari layar kasir cabangnya; halaman ini memantau hasil & selisihnya."
          />
          <Link href="/pos/opname/baru" className="btn-acc" style={{ textDecoration: "none", whiteSpace: "nowrap" }}>
            <i className="ti ti-plus" /> Buat Perintah
          </Link>
        </div>

        <form method="get" style={{ display: "flex", gap: 6, marginBottom: 10 }}>
          <select className="fi" name="status" defaultValue={status ?? ""} style={{ width: 160 }}>
            <option value="">Aktif &amp; selesai</option><option value="semua">Semua riwayat</option><option value="Batal">Batal</option>
            <option value="Terbuka">Terbuka</option>
            <option value="Selesai">Selesai</option>
          </select>
          <button type="submit" className="btn-def" style={{ padding: "4px 12px", fontSize: 10.5 }}>
            <i className="ti ti-filter" /> Filter
          </button>
        </form>

        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 960 }}>
            <thead>
              <tr>
                <th>Nomor #</th>
                <th>Tanggal Mulai</th>
                <th>Gudang</th>
                <th>Penanggung Jawab</th>
                <th>Dikerjakan oleh</th>
                <th>Keterangan</th>
                <th>Hasil</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ fontWeight: 500, fontSize: 11.5 }}>
                    <Link href={`/pos/opname/${r.id}`} style={{ color: "var(--ac)" }}>{r.no_opname}</Link>
                  </td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtD(r.tanggal_mulai)}</td>
                  <td style={{ fontSize: 11.5 }}>
                    {r.warehouses?.name ?? "—"}
                    {(r.opname_order_items?.length ?? 0) > 0 && (
                      <span className="bge o" style={{ marginLeft: 5 }}>Sebagian · {r.opname_order_items!.length}</span>
                    )}
                  </td>
                  <td style={{ fontSize: 11.5 }}>{r.penanggung_jawab}</td>
                  <td style={{ fontSize: 11.5 }} data-dikerjakan-oleh>{dikerjakanOleh(petugasPerSo[r.id] ?? [], r.dikerjakan_oleh, true)}</td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.keterangan ?? ""}</td>
                  <td style={{ fontSize: 11.5 }}>{r.opname_results?.length
                    ? <Link href={`/pos/opname/${r.id}#hasil`}>{r.opname_results.map(result => result.no_hasil).join(", ")}</Link>
                    : "—"}</td>
                  <td>
                    <span className={`bge ${r.status === "Selesai" ? "g" : r.status === "Batal" ? "r" : "o"}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                    Belum ada perintah stok opname.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <ListPagination path="/pos/opname" query={{ status: status ?? "" }} total={count} pageInfo={pageInfo} />
      </div>
      <DaftarLaporan data={laporanDaftar} />
    </>
  );
}
