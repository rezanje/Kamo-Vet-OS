// Unduh Excel kartu Dashboard "Ringkasan Transaksi & Pelanggan" (permintaan Andri, 30 Nov 2026).
//
//   GET ?rp=<periode>&rc=<cabang-uuid>  ->  .xlsx (kartu sesuai filter)
//   GET ?rp=<periode>&semua=1           ->  .xlsx semua cabang berdampingan (filter cabang diabaikan, periode dipakai)
//
// Angka TIDAK datang dari browser: server membaca ulang lewat fungsi yang sama dengan kartu (muatRingkasanTransaksi) memakai sesi pengguna,
// jadi peran (OWNER/ADMIN/ADMIN_UMUM/FINANCE), cakupan cabang dan RLS sama persis dengan layar. Peran lain = 403 sebelum database dibaca.
// Jalur /api tidak dijaga middleware modul, karena itu pagar peran ada di sini.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { bolehLihatRingkasan } from "@/lib/ringkasan-transaksi";
import { muatRingkasanPerCabang, muatRingkasanTransaksi } from "@/lib/ringkasan-transaksi-server";
import { namaBerkasRingkasan, susunBerkasRingkasan, TIPE_XLSX } from "@/lib/ringkasan-transaksi-excel";
import { hariIniWIB } from "@/lib/tanggal";

const TANPA_CACHE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const galat = (pesan: string, status: number) => NextResponse.json({ error: pesan }, { status, headers: TANPA_CACHE });

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error: sesiError } = await supabase.auth.getUser();
  if (sesiError || !user) return galat("Sesi berakhir. Masuk lagi.", 401);
  const { data: profil, error: profilError } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profilError || !profil?.role) return galat("Hak akses belum dapat diperiksa. Coba lagi sebentar lagi.", 503);
  if (!bolehLihatRingkasan(profil.role)) return galat("Unduhan ini hanya untuk Owner, Admin, Admin Umum, dan Finance.", 403);

  const params = new URL(request.url).searchParams;
  const semuaCabang = params.get("semua") === "1";
  let data; let perCabang;
  try {
    if (semuaCabang) {
      const hasil = await muatRingkasanPerCabang(supabase, profil.role, { periode: params.get("rp"), hariIni: hariIniWIB() });
      if (hasil && hasil.galat !== undefined) return galat(hasil.galat, 500);
      data = hasil?.kartu ?? null; perCabang = hasil?.perCabang;
    } else {
      data = await muatRingkasanTransaksi(supabase, profil.role, { periode: params.get("rp"), cabang: params.get("rc"), hariIni: hariIniWIB() });
    }
  } catch {
    return galat("Ringkasan belum dapat dihitung. Coba lagi sebentar lagi.", 500);
  }
  if (!data) return galat("Ringkasan transaksi belum tersedia.", 503);
  if (data.galat !== undefined) return galat(data.galat, 500);

  try {
    const sekarang = new Date(Date.now() + 7 * 3600_000).toISOString();
    const bytes = await susunBerkasRingkasan(data, { tanggalUnduh: `${sekarang.slice(0, 10)} ${sekarang.slice(11, 16)} WIB`, perCabang });
    return new NextResponse(Buffer.from(bytes), {
      headers: { ...TANPA_CACHE, "Content-Type": TIPE_XLSX, "Content-Disposition": `attachment; filename="${namaBerkasRingkasan(data, semuaCabang)}"` },
    });
  } catch {
    return galat("Berkas Excel gagal dibuat. Coba lagi sebentar lagi.", 500);
  }
}
