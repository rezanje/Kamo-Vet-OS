import { NextResponse } from "next/server";
import { jawabExcel, jawabGalatUnduh, rentangUnduh, tolakUnduh } from "@/lib/laporan-unduh-server";
import { createClient } from "@/lib/supabase/server";
import { muatPelangganTeratas } from "../data";

export async function GET(request: Request) {
  const tolak = await tolakUnduh(await createClient(), "/laporan/pelanggan-teratas");
  if (tolak) return tolak;
  const rentang = rentangUnduh(new URL(request.url).searchParams);
  if (!rentang) return NextResponse.json({ error: "Tanggal tidak sah" }, { status: 400 });
  const { dari, sampai } = rentang;
  let rows;
  try { rows = await muatPelangganTeratas(dari, sampai); } catch (error) { return jawabGalatUnduh(error); }
  const trx = rows.reduce((a, r) => a + r.trx, 0), total = rows.reduce((a, r) => a + r.total, 0);
  return jawabExcel(`pelanggan-teratas-${dari}-${sampai}`, "Pelanggan teratas", [
    { judul: "Peringkat", lebar: 10 }, { judul: "Pelanggan", lebar: 32 }, { judul: "No. HP", lebar: 18 }, { judul: "Golongan", lebar: 16 },
    { judul: "Transaksi", lebar: 11, format: "#,##0" }, { judul: "Total belanja", lebar: 18, format: "#,##0" },
    { judul: "Rata-rata", lebar: 16, format: "#,##0" }, { judul: "Terakhir", lebar: 13, format: "dd/mm/yyyy" },
  ], rows.map((r, i) => [i + 1, r.nama, r.hp, r.golongan, r.trx, r.total, r.total / r.trx, r.terakhir ? new Date(`${r.terakhir.slice(0, 10)}T00:00:00Z`) : ""]), [
    ["Pelanggan teratas"], ["Dari tanggal WIB", dari], ["Sampai tanggal WIB", sampai],
    ["Pelanggan belanja", rows.length], ["Jumlah transaksi", trx], ["Total belanja (Rp)", total],
    ["Keterangan", "Petshop, online, klinik (sudah lunas), dan faktur grosir digabung. Retur tidak dikurangkan."],
  ]);
}
