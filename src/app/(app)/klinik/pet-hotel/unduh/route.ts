import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { tanggalSah, tanggalWIB } from "@/lib/pet-hotel";
import { bangunExcelPetHotel, namaBerkasPetHotel } from "@/lib/pet-hotel-excel";
import { PetHotelError, muatLaporan, muatPapan, rentangLaporan } from "@/lib/pet-hotel-server";
import { TIPE_XLSX } from "@/lib/ringkasan-transaksi-excel";

const HEADER = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Unduh Excel Pet Hotel (tugas tanggal itu + laporan rentang). Dibaca ulang di server dengan sesi pengguna (cabang menurut hak akses); tanpa nomor HP.
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Perlu masuk" }, { status: 401, headers: HEADER });
  const p = new URL(request.url).searchParams;
  const cabang = p.get("cabang") && UUID.test(p.get("cabang")!) ? p.get("cabang")! : null;
  const tanggal = p.get("tanggal") && tanggalSah(p.get("tanggal")) ? p.get("tanggal")! : tanggalWIB(new Date());
  const rentang = rentangLaporan(p.get("dari") ?? undefined, p.get("sampai") ?? undefined);
  try {
    const [papan, laporan] = await Promise.all([muatPapan(supabase, { cabang, tanggal }), muatLaporan(supabase, rentang.dari, rentang.sampai, cabang)]);
    const buffer = await bangunExcelPetHotel(papan, laporan, { cabangDipilih: cabang ? (papan.tamu[0]?.branch_name ?? laporan.per_cabang[0]?.branch_name ?? null) : null });
    return new NextResponse(new Uint8Array(buffer), { headers: { ...HEADER, "Content-Type": TIPE_XLSX, "Content-Disposition": `attachment; filename="${namaBerkasPetHotel(rentang.dari, rentang.sampai, tanggal)}"` } });
  } catch (e) {
    const pesan = e instanceof PetHotelError ? e.message : "Unduhan belum dapat dibuat.";
    return NextResponse.json({ error: pesan }, { status: /Akses ditolak|Admin Online/.test(pesan) ? 403 : 500, headers: HEADER });
  }
}
