import { opnameHasResult } from "@/lib/opname-result-presence";
import { SelisihLangsungPanel } from "./SelisihLangsungPanel";
import { ListLoadFailure } from "@/components/ListPagination";
import { OpnameCancellationPanel } from "@/components/OpnameCancellationPanel";
import { opnameCancellationBlock, opnameWarehouseIds, type OpnameCancellation } from "@/lib/opname-cancellation";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { HasilView } from "./HasilView";
import { BebanKaryawanPanel } from "./BebanKaryawanPanel";
import { DaftarHitung } from "@/app/kasir/opname/[id]/DaftarHitung";
import { bacaLaporanOrder, penggunaOwner, type LaporanLengkap } from "@/lib/opname-laporan";
import { LaporanTampil } from "./LaporanTampil";
import { PetugasPanel, muatPanelPetugas } from "@/components/PetugasPanel";
import { bacaPetugas, dikerjakanOleh } from "@/lib/opname-petugas";

type Order = OpnameCancellation & {
  id: string;
  no_opname: string;
  tanggal_mulai: string;
  penanggung_jawab: string;
  dikerjakan_oleh: string | null;
  keterangan: string | null;
  status: string;
  warehouse_id: string;
  warehouses: { name: string; type: string } | null;
};

const fmtD = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "long", year: "numeric" });

export default async function OpnameDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ success?: string; error?: string; revisi?: string }>;
}) {
  const { id } = await params;
  const { success, error, revisi } = await searchParams;
  const supabase = await createClient();

  const {data:{user}} = await supabase.auth.getUser();
  if (!user) notFound();
  const allowedWarehouses = await opnameWarehouseIds(supabase,user.id);
  const { data: orderRaw } = await supabase
    .from("opname_orders")
    .select("id, no_opname, tanggal_mulai, penanggung_jawab, dikerjakan_oleh, keterangan, status, cancelled_at, cancelled_by, cancelled_by_name, cancel_reason, warehouse_id, warehouses(name, type)")
    .eq("id", id).in("warehouse_id",allowedWarehouses).maybeSingle();
  if (!orderRaw) notFound();
  const order = orderRaw as unknown as Order;

  const { count } = await supabase
    .from("opname_order_items").select("*", { count: "exact", head: true }).eq("order_id", id);
  const jumlahLingkup = count ?? 0;

  let partialResult = false;
  try { partialResult = order!.status === "Terbuka" && await opnameHasResult(supabase, id); }
  catch (loadError) { return <ListLoadFailure error={loadError} label="Hasil opname" />; }

  // Dipanggil sebagai fungsi (bukan elemen): panel ini hanya membaca dan tidak pernah boleh menjatuhkan halaman; galat apa pun menjadi pesan/tersembunyi di dalam panel.
  const panelSelisih = order.status === "Terbuka" && !partialResult ? await SelisihLangsungPanel({ orderId: order.id }) : null;
  const blockedReason = order.status === "Terbuka" ? await opnameCancellationBlock(supabase,id) : null;
  // SO sebagian = laporan saja: perintah Selesai yang punya laporan menampilkan LAPORAN (bukan hasil posting). Kolom nilai hanya bila database mengirimkannya.
  let laporan: LaporanLengkap | null = null;
  if (order.status === "Selesai") {
    try { laporan = await bacaLaporanOrder(supabase, id, /^\d+$/.test(revisi ?? "") ? Number(revisi) : undefined); }
    catch (loadError) { return <ListLoadFailure error={loadError} label="Laporan SO" />; }
  }
  const bolehKelola = laporan ? await penggunaOwner(supabase, user.id) : false;
  const hitungDiSini = (order.warehouses?.type ?? "RETAIL") !== "RETAIL";
  // Petugas lewat akun pengguna (PR A). Gagal baca = null: layar lama tetap utuh dan teks bebas "Dikerjakan oleh" tetap tampil.
  const petugasInfo = await bacaPetugas(supabase, id);
  const namaPetugas = (petugasInfo?.petugas ?? []).filter((p) => p.status === "aktif").map((p) => p.nama);
  const dataPanel = await muatPanelPetugas(supabase, petugasInfo, order.warehouse_id, order.status === "Terbuka");

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <BackLink href="/pos/opname" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </BackLink>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>{order.no_opname}</span>
        <span className={`bge ${order.status === "Selesai" ? "g" : "o"}`}>{order.status}</span>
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
        <SecHeader num="01" title="PERINTAH STOK OPNAME" desc={order.keterangan ?? (jumlahLingkup ? "Hitung fisik sebagian barang di gudang." : "Hitung fisik seluruh barang di gudang.")} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(140px, 1fr))", gap: 10 }}>
          <div>
            <div className="flab">Tanggal mulai</div>
            <div style={{ fontSize: 12 }}>{fmtD(order.tanggal_mulai)}</div>
          </div>
          <div>
            <div className="flab">Gudang</div>
            <div style={{ fontSize: 12 }}>{order.warehouses?.name ?? "—"}</div>
          </div>
          <div>
            <div className="flab">Lingkup</div>
            <div style={{ fontSize: 12 }}>
              {jumlahLingkup > 0
                ? <><span className="bge o">Sebagian</span> {jumlahLingkup} barang</>
                : <><span className="bge b">Penuh</span> seluruh gudang</>}
            </div>
          </div>
          <div>
            <div className="flab">Penanggung jawab</div>
            <div style={{ fontSize: 12 }}>{order.penanggung_jawab}</div>
          </div>
          <div>
            <div className="flab">Dikerjakan oleh</div>
            <div style={{ fontSize: 12 }} data-dikerjakan-oleh>{dikerjakanOleh([...new Set(namaPetugas)], order.dikerjakan_oleh)}</div>
          </div>
        </div>
      </div>

      <PetugasPanel orderId={order.id} terbuka={order.status === "Terbuka"} kembali="pos" info={petugasInfo} {...dataPanel} nomor="01b" />

      <OpnameCancellationPanel order={order} blockedReason={blockedReason} cashier={false}/>

      {/* Gudang toko (RETAIL) dihitung hanya dari layar kasir (keputusan meeting 14 Agustus) —
          satu pintu, supaya tidak ada dua cara menghitung barang yang sama. Gudang klinik (VET),
          DC dan gudang lain tidak punya layar kasir petshop, jadi pintunya di sini. */}
      {partialResult ? <>
        <div className="p2ban" role="alert">Sudah ada hasil tersimpan tetapi perintah belum selesai. Stok dan jurnal mungkin belum lengkap. Periksa hasil asal bersama back office; jangan posting ulang.</div>
        <HasilView orderId={order!.id} />
      </> : order.status === "Terbuka" && hitungDiSini ? (
        <DaftarHitung orderId={order.id} warehouseId={order.warehouse_id} kembali="pos" />
      ) : order.status === "Terbuka" ? (
        <div className="crm-sec">
          <SecHeader num="02" title="HITUNGAN BELUM MASUK" desc="Perintah ini masih menunggu hitungan fisik." />
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>
            Hitung fisik dikerjakan dari layar kasir cabang bersangkutan. Halaman ini hanya menampilkan
            hasil dan riwayatnya.
          </div>
        </div>
      ) : order.status === "Selesai" && laporan ? (
        <LaporanTampil data={laporan} kembali="pos" bolehKelola={bolehKelola} orderId={order.id} />
      ) : order.status === "Selesai" ? (
        <>
          <div style={{ marginBottom: 12 }}><Link href={`/laporan/hasil-opname?order=${encodeURIComponent(order.id)}&dari=${encodeURIComponent(order.tanggal_mulai)}&tampil=1`} className="btn">
            Laporan hasil SO: modal FIFO / harga jual
          </Link></div>
          <HasilView orderId={order.id} allowCorrections />
          {/* F2: ringkasan selisih kurang (HPP & harga jual) + beban ke karyawan; hanya Owner/Finance/izin. */}
          <BebanKaryawanPanel orderId={order.id} />
        </>
      ) : null}

      {/* PR B (Andri 4 Des 2026): pantau selisih langsung. Blok TERPISAH dari layar hitung; database hanya menjawab Owner/Finance (peran lain: panel tidak tampil). */}
      {panelSelisih}
    </>
  );
}
