import { NextResponse } from "next/server";
import { jawabExcel, jawabGalatUnduh, rentangUnduh, tolakUnduh } from "@/lib/laporan-unduh-server";
import { KANAL_SEMUA, LABEL_KANAL } from "@/lib/laporan-transaksi";
import { createClient } from "@/lib/supabase/server";
import { muatPenjualanRinci } from "../data";

const JAM_WIB = 7 * 3_600_000;

export async function GET(request: Request) {
  const tolak = await tolakUnduh(await createClient(), "/laporan/penjualan-rinci");
  if (tolak) return tolak;
  const params = new URL(request.url).searchParams;
  const rentang = rentangUnduh(params);
  if (!rentang) return NextResponse.json({ error: "Tanggal tidak sah" }, { status: 400 });
  const { dari, sampai } = rentang;
  const saring = { cabang: params.get("cabang") ?? "", cabangId: params.get("cabang_id") ?? "", kanal: params.get("kanal") ?? "" };
  let hasil;
  try { hasil = await muatPenjualanRinci({ dari, sampai, ...saring }); } catch (error) { return jawabGalatUnduh(error); }
  const { rows, cabangList, totalOmzet, totalRetur, totalFee, totalRefundedFee, perKanal } = hasil;
  const rp = "#,##0.##";
  return jawabExcel(`rincian-penjualan-${dari}-${sampai}`, "Rincian penjualan", [
    { judul: "No. Dokumen", lebar: 24 }, { judul: "Waktu (WIB)", lebar: 18, format: "dd/mm/yyyy hh:mm" }, { judul: "Jenis", lebar: 10 },
    { judul: "Cabang", lebar: 20 }, { judul: "Pelanggan", lebar: 28 }, { judul: "Pembayaran", lebar: 26 }, { judul: "Status", lebar: 13 },
    { judul: "Nilai sebelum fee", lebar: 18, format: rp }, { judul: "Fee merchant", lebar: 14, format: rp }, { judul: "Retur", lebar: 14, format: rp },
    { judul: "Retur fee", lebar: 12, format: rp }, { judul: "Total bersih", lebar: 18, format: rp }, { judul: "Kasir", lebar: 24 },
  ], rows.map((r) => [
    // Excel tidak mengenal zona waktu: jam WIB ditulis apa adanya. Faktur grosir hanya punya tanggal (tampil 00:00).
    r.nomor, new Date(Date.parse(r.waktu) + JAM_WIB), r.kanal, r.cabang, r.pelanggan, r.metode, r.status,
    r.merchandise, r.merchantFee, r.retur, r.refundedFee, r.total - r.retur, r.kasir,
  ]), [
    ["Rincian penjualan per transaksi"], ["Dari tanggal WIB", dari], ["Sampai tanggal WIB", sampai],
    ["Cabang", saring.cabangId ? cabangList.find((b) => b.id === saring.cabangId)?.name ?? "Cabang tidak tersedia" : saring.cabang || "Semua cabang"],
    ["Jenis", saring.kanal || "Semua jenis"], ["Jumlah transaksi", rows.length], ["Nilai sebelum fee (Rp)", totalOmzet - totalFee],
    ["Fee merchant (Rp)", totalFee], ["Total tagihan (Rp)", totalOmzet], ["Retur (Rp)", totalRetur], ["Retur fee (Rp)", totalRefundedFee],
    ["Tagihan bersih (Rp)", totalOmzet - totalRetur], ...KANAL_SEMUA.map((k) => [`${LABEL_KANAL[k]} (Rp)`, perKanal(k)]),
  ]);
}
